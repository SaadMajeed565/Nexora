// Workflow runner for a generated agent: walks the blueprint workflow
// for one incoming message, calling real tools along the way, and
// returns the reply plus a plain trace of what happened.
//
// Design rules:
// - The runner never throws for agent-level problems (a missing tool, a
//   tool error, an unconfigured toolkit, a handler bug, a model
//   failure). Every failure is recorded in the trace and the walk
//   carries on; the reply at the end is where config.fallback and the
//   talk-only message live. Only a truly malformed call shape is the
//   caller's problem, and even that degrades to a fallback reply.
// - Tools are resolved through config.toolMap: a workflow step names a
//   BLUEPRINT tool ("Search inbox"), the map says which catalog tool
//   that is ({ toolkit, catalogName }), and the generated registry's
//   getTool(toolkit, catalogName) returns the runnable module.
// - Credentials come only from the generated credentials.js (via the
//   caller). A toolkit absent from credentialsByToolkit is simply not
//   configured: if its tool then throws a credentials error, the step
//   is recorded as skipped instead of failing the run. Tools that need
//   no credentials (schedule, http, webhook) are unaffected — they
//   never throw credentials errors.
// - Variable keying (the shared contract): every step result is stored
//   under BOTH vars[step.id] and vars[step.config.produces] when a
//   produces name is set, so handlers may read either key. This holds
//   for EVERY step type: the trigger payload (seeded the same way
//   before the walk starts), tool outputs, response-step reply text
//   (a response step's result is the composed reply string), and
//   decision outcomes ({ goto }). ctx.vars is the single store the
//   Builder brief promises — a later handler reading a declared
//   produces name (e.g. a send step reading the reply a response step
//   composed) always finds the value there.
// - Every tool call input is validated with the tool's own zod schema
//   (tool.input.parse) before tool.run is called; a schema failure is
//   recorded in the trace as a "schema error:" entry and the step
//   result is null — unvalidated input never reaches run().
// - A tool step config may carry compose: { field, instruction? } —
//   the named tool input field is then written by the model (answer
//   the user's message using the collected step results) before
//   validation, instead of a static string or a raw data dump.
// - Governance (config.governance, written by assembly from the
//   agent's platform governance settings) is enforced here: a step
//   whose toolkit is disabled is skipped, and under writePolicy
//   "deny" a write tool (its module declares write === true) is
//   refused. "confirm" degrades to the same block-with-notice — a
//   standalone agent has no approval channel to confirm through.
//   Read tools and the "allow" policy are unaffected.
// - The trace (steps) only ever carries fixed detail strings, step
//   names and error messages — never credential values and never raw
//   tool inputs.
const { z } = require('zod');
const logger = require('./logger');

// A workflow with a loop in it must not spin forever: after this many
// step executions the walk stops and the fallback reply is produced.
const MAX_STEPS = 50;

// Cap on how much tool-result text goes into a model prompt, so one
// huge tool result cannot blow up the reply or decision call.
const SUMMARY_LIMIT = 4000;

// How many past turns go into reply / compose prompts.
const HISTORY_LIMIT = 10;

// Look up a {{variable}} name: "message" is the incoming message,
// anything else comes from vars (step results). Dotted paths
// ({{order.id}}) walk into an object result. Missing names resolve to
// undefined; the substitution code decides how to render that.
function lookupVar(name, vars, input) {
  if (name === 'message') return input.message;
  const parts = name.split('.');
  let value = vars[parts[0]];
  for (let i = 1; i < parts.length && value != null; i++) {
    value = value[parts[i]];
  }
  return value;
}

// Render a value for inline substitution inside a longer string:
// objects become JSON, missing values become empty text.
function renderInline(value) {
  if (value == null) return '';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

const WHOLE_REF = /^\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}$/;
const INLINE_REF = /\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g;

// Substitute {{variables}} in one config value. A string that is
// exactly one {{reference}} passes the RAW value through (an object
// stays an object, a number stays a number) — that is how a later step
// receives a structured result instead of its JSON text. Any other
// string gets inline substitution and stays a string; values are NOT
// re-parsed as numbers/booleans afterwards. Objects and arrays are
// walked recursively so nested config is substituted too.
function substituteValue(value, vars, input) {
  if (typeof value === 'string') {
    const whole = value.match(WHOLE_REF);
    if (whole) {
      const raw = lookupVar(whole[1], vars, input);
      return raw === undefined ? '' : raw;
    }
    return value.replace(INLINE_REF, (_match, name) =>
      renderInline(lookupVar(name, vars, input))
    );
  }
  if (Array.isArray(value)) {
    return value.map((item) => substituteValue(item, vars, input));
  }
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      out[key] = substituteValue(item, vars, input);
    }
    return out;
  }
  return value;
}

// The tool call input for a step: its config with the reserved keys
// removed ("produces" names where the RESULT goes, "compose" drives
// model composition of one field — neither is a tool argument) and
// every value substituted.
function buildCallInput(step, vars, input) {
  const config = step.config || {};
  const callInput = {};
  for (const [key, value] of Object.entries(config)) {
    if (key === 'produces' || key === 'compose') continue;
    callInput[key] = substituteValue(value, vars, input);
  }
  return callInput;
}

// A short, prompt-safe summary of the step results collected so far.
// Empty string when nothing has been collected.
function summariseVars(vars) {
  const entries = Object.entries(vars || {});
  if (!entries.length) return '';
  const lines = entries.map(([key, value]) => {
    const rendered =
      value == null
        ? String(value)
        : typeof value === 'object'
          ? JSON.stringify(value)
          : String(value);
    return `- ${key}: ${rendered}`;
  });
  const text = lines.join('\n');
  return text.length > SUMMARY_LIMIT
    ? `${text.slice(0, SUMMARY_LIMIT)}…`
    : text;
}

// Normalise a caller-supplied history array to clean { role, content }
// turns. Anything malformed is dropped rather than trusted.
function normaliseHistory(history) {
  if (!Array.isArray(history)) return [];
  return history
    .filter((turn) => turn && typeof turn.content === 'string')
    .map((turn) => ({
      role: turn.role === 'assistant' ? 'assistant' : 'user',
      content: turn.content,
    }));
}

// The recent conversation history as a labelled prompt block, or ''
// when there is none. Labelled as history so the model treats it as
// context, not as new instructions.
function formatHistory(history) {
  if (!history || !history.length) return '';
  const recent = history.slice(-HISTORY_LIMIT);
  const lines = recent.map(
    (turn) => `${turn.role === 'assistant' ? 'Assistant' : 'User'}: ${turn.content}`
  );
  return `Conversation history:\n${lines.join('\n')}`;
}

// The system prompt for reply composition: the agent's own prompt plus
// its fallback instruction, so a reply that could not complete the task
// still behaves the way the blueprint said it should.
function buildReplySystem(config, agentModule) {
  const parts = [];
  if (agentModule && agentModule.systemPrompt) {
    parts.push(agentModule.systemPrompt);
  }
  if (config && config.fallback) {
    parts.push(
      `If you cannot complete the task with the information available: ${config.fallback}`
    );
  }
  return parts.join('\n');
}

// The prompt for reply composition: the conversation history (when
// any), the user's message, and whatever the tool steps collected,
// labelled as results (not instructions).
function buildReplyPrompt(message, vars, history) {
  const parts = [];
  const historyBlock = formatHistory(history);
  if (historyBlock) parts.push(historyBlock);
  parts.push(message);
  const summary = summariseVars(vars);
  if (summary) {
    parts.push(`Results collected by the workflow steps:\n${summary}`);
  }
  return parts.join('\n\n');
}

// The prompt for composing an outgoing tool message (see the compose
// handling in runToolStep): history + the user's message + the
// collected step results.
function buildComposePrompt(message, vars, history) {
  const parts = [];
  const historyBlock = formatHistory(history);
  if (historyBlock) parts.push(historyBlock);
  parts.push(`User message: ${message}`);
  const summary = summariseVars(vars);
  if (summary) {
    parts.push(`Results collected by the workflow steps:\n${summary}`);
  }
  parts.push('Write the outgoing message now. Output only the message text.');
  return parts.join('\n\n');
}

const DEFAULT_COMPOSE_INSTRUCTION =
  "Write the outgoing message: answer the user's message using the collected step results. Be helpful and concise. Output only the message text.";

// Trace detail for a zod schema failure. Kept distinct from ordinary
// step errors ("schema error:" prefix) so callers and tests can tell
// "the generated config did not match the tool contract" apart from
// "the tool ran and failed".
function schemaErrorDetail(err) {
  if (err && Array.isArray(err.issues) && err.issues.length) {
    const issues = err.issues
      .map((issue) => {
        const where =
          Array.isArray(issue.path) && issue.path.length
            ? issue.path.join('.')
            : '(root)';
        return `${where}: ${issue.message}`;
      })
      .join('; ');
    return `schema error: ${issues}`;
  }
  return `schema error: ${err && err.message ? err.message : String(err)}`;
}

// The no-model reply. Talk-only mode must be obvious, never a fake
// answer: name the agent, say plainly that no model key is configured
// and how to set one, and include the tool results if any were
// collected (the tools really ran — the user should see their output).
// With no results, the blueprint's fallback sentence is the most
// useful thing left to say.
function buildTalkOnlyReply(config, vars) {
  const name = (config && config.name) || 'This agent';
  const lines = [
    `${name} is running in talk-only mode: no model key is configured, so it cannot compose a reply. Set GEMINI_API_KEY in the project's .env file and restart the agent.`,
  ];
  const summary = summariseVars(vars);
  if (summary) {
    lines.push(`Tool results collected:\n${summary}`);
  } else if (config && config.fallback) {
    lines.push(config.fallback);
  }
  return lines.join('\n');
}

// Execute the workflow for one incoming message.
//   config               the parsed agent.config.json
//   tools                the generated registry ({ tools, getTool })
//   credentialsByToolkit from the generated credentials.js ({} default)
//   agentModule          the per-agent src/agent.js ({ systemPrompt, handlers? })
//   model                getModel() result, or null in talk-only mode
//   message              the incoming user message (string)
//   payload              structured trigger payload ({ message, sender, ... });
//                        triggerPayload is accepted as an alias. When no
//                        payload is supplied it defaults to
//                        { message, sender: 'chat' }.
//   history              prior conversation turns ([{ role, content }])
// Returns { reply, steps } where steps is the execution trace:
// [{ id, name, type, detail }].
async function runWorkflow({
  config,
  tools,
  credentialsByToolkit,
  agentModule,
  model,
  message,
  payload,
  triggerPayload,
  history,
} = {}) {
  const safeConfig = config || {};
  const creds = credentialsByToolkit || {};
  const agent = agentModule || {};
  const handlers = agent.handlers || {};
  const workflow = Array.isArray(safeConfig.workflow)
    ? safeConfig.workflow
    : [];
  const stepsById = new Map(workflow.map((step) => [step.id, step]));
  const vars = {};
  const safeHistory = normaliseHistory(history);

  // The trigger payload: what the triggering event carried, beyond the
  // bare message text — for a WhatsApp-style agent that is
  // { message, sender, ... }, which is what makes
  // {{incoming_message.sender}} resolvable at all.
  const suppliedPayload =
    payload && typeof payload === 'object' && !Array.isArray(payload)
      ? payload
      : triggerPayload &&
          typeof triggerPayload === 'object' &&
          !Array.isArray(triggerPayload)
        ? triggerPayload
        : null;
  const triggerData = suppliedPayload
    ? { ...suppliedPayload }
    : { message, sender: 'chat' };
  if (triggerData.message == null || triggerData.message === '') {
    triggerData.message = message;
  }
  const input = {
    message,
    payload: triggerData,
    sender: triggerData.sender,
  };
  const steps = [];
  let reply = null;

  // Store a step result under BOTH keys of the shared contract: the
  // step id and the step's produces name (when one is set).
  function storeResult(step, value) {
    vars[step.id] = value;
    const produces = step.config && step.config.produces;
    if (produces && produces !== step.id) {
      vars[produces] = value;
    }
  }

  // Seed the trigger payload before the walk, under the trigger
  // step's id and its produces name, so the very first handler or
  // substitution can already read it.
  const triggerStep = workflow.find((step) => step.type === 'trigger');
  if (triggerStep) {
    storeResult(triggerStep, triggerData);
  }

  // Reply composition, shared by response steps and by a walk that ends
  // without one. With a model, the model writes the reply from the
  // history + message + tool results; a model failure degrades to the
  // talk-only text rather than failing the run. Without a model,
  // talk-only.
  async function produceReply() {
    if (model) {
      try {
        const text = await model.generateText({
          system: buildReplySystem(safeConfig, agent),
          prompt: buildReplyPrompt(message, vars, safeHistory),
        });
        if (typeof text === 'string' && text.trim()) return text;
      } catch (err) {
        // Fall through to the talk-only text below.
      }
    }
    return buildTalkOnlyReply(safeConfig, vars);
  }

  // Call a step's handler if the per-agent file defines one. Handler
  // errors are programmer errors in generated code: record them in the
  // trace and carry on with default behaviour — never crash the run.
  async function callHandler(step) {
    const handler = handlers[step.id];
    if (typeof handler !== 'function') return undefined;
    try {
      return await handler({
        tools,
        credentialsByToolkit: creds,
        vars,
        input,
        model,
        step,
      });
    } catch (err) {
      steps.push({
        id: step.id,
        name: step.name,
        type: step.type,
        detail: `handler error: ${err && err.message ? err.message : String(err)}`,
      });
      return undefined;
    }
  }

  // One tool step. Returns the next step id, or null to end the walk.
  async function runToolStep(step) {
    const blueprintToolName = step.tool;
    const mapping =
      blueprintToolName && safeConfig.toolMap
        ? safeConfig.toolMap[blueprintToolName]
        : undefined;

    if (!mapping) {
      storeResult(step, null);
      steps.push({
        id: step.id,
        name: step.name,
        type: step.type,
        detail: `skipped: no tool mapping for "${blueprintToolName || ''}"`,
      });
      return step.next || null;
    }

    const { toolkit, catalogName } = mapping;

    // Governance: a disabled toolkit's steps never run — not the
    // handler, not the tool. The step result is null and the trace
    // says plainly why.
    const governance = safeConfig.governance || {};
    const disabledToolkits = Array.isArray(governance.disabledToolkits)
      ? governance.disabledToolkits
      : [];
    if (disabledToolkits.includes(toolkit)) {
      storeResult(step, null);
      steps.push({
        id: step.id,
        name: step.name,
        type: step.type,
        detail: 'skipped: toolkit disabled by governance',
      });
      logger.info('governance.toolkit_disabled', {
        step: step.id,
        toolkit,
        catalogName,
      });
      return step.next || null;
    }

    let tool = null;
    try {
      if (tools && typeof tools.getTool === 'function') {
        tool = tools.getTool(toolkit, catalogName);
      } else if (tools && Array.isArray(tools.tools)) {
        tool =
          tools.tools.find(
            (t) => t && t.toolkit === toolkit && t.name === catalogName
          ) || null;
      }
    } catch (err) {
      tool = null;
    }
    if (!tool || typeof tool.run !== 'function') {
      storeResult(step, null);
      steps.push({
        id: step.id,
        name: step.name,
        type: step.type,
        detail: `skipped: tool not found (${toolkit}/${catalogName})`,
      });
      return step.next || null;
    }

    // Governance: write policy. A tool whose module declares
    // write === true is refused under "deny", and blocked with a
    // notice under "confirm" (documented degradation: a standalone
    // agent has no approval channel, so confirm cannot be honoured
    // as an interactive prompt — same behaviour as platform chat).
    const writePolicy = governance.writePolicy || 'allow';
    if (tool.write === true && writePolicy === 'deny') {
      storeResult(step, null);
      steps.push({
        id: step.id,
        name: step.name,
        type: step.type,
        detail: `refused: write tool blocked by governance (writePolicy: deny) — ${toolkit}/${catalogName} was not called`,
      });
      logger.warn('governance.write_denied', {
        step: step.id,
        toolkit,
        catalogName,
      });
      return step.next || null;
    }
    if (tool.write === true && writePolicy === 'confirm') {
      storeResult(step, null);
      steps.push({
        id: step.id,
        name: step.name,
        type: step.type,
        detail: `blocked: write tool requires confirmation under governance (writePolicy: confirm) but a standalone agent has no approval channel — ${toolkit}/${catalogName} was not called`,
      });
      logger.warn('governance.write_blocked_confirm', {
        step: step.id,
        toolkit,
        catalogName,
      });
      return step.next || null;
    }

    // The handler runs first: { input } overrides the call input,
    // { output } skips the call entirely and becomes the step result.
    const handlerResult = await callHandler(step);
    if (
      handlerResult &&
      Object.prototype.hasOwnProperty.call(handlerResult, 'output')
    ) {
      storeResult(step, handlerResult.output);
      steps.push({
        id: step.id,
        name: step.name,
        type: step.type,
        detail: 'handler provided output (tool call skipped)',
      });
      return step.next || null;
    }

    let callInput = buildCallInput(step, vars, input);
    if (
      handlerResult &&
      handlerResult.input &&
      typeof handlerResult.input === 'object'
    ) {
      // Handler input overrides the config-derived input key by key, so
      // a handler can adjust one argument without restating them all.
      callInput = { ...callInput, ...handlerResult.input };
    }

    // Compose: when the step config asks for it, the model writes the
    // named input field from the user's message + collected results,
    // BEFORE validation, so the composed text is what gets validated
    // and sent — never a static string or a raw JSON dump of a result.
    // With no model (or a failed compose) the config's static value
    // for the field wins when present; otherwise a plain-language
    // summary of the collected results is used.
    const compose = step.config && step.config.compose;
    if (
      compose &&
      typeof compose === 'object' &&
      typeof compose.field === 'string' &&
      compose.field
    ) {
      const field = compose.field;
      let composed = null;
      if (model) {
        try {
          const instruction =
            typeof compose.instruction === 'string' &&
            compose.instruction.trim()
              ? compose.instruction
              : DEFAULT_COMPOSE_INSTRUCTION;
          const system = [buildReplySystem(safeConfig, agent), instruction]
            .filter(Boolean)
            .join('\n');
          const text = await model.generateText({
            system,
            prompt: buildComposePrompt(message, vars, safeHistory),
          });
          if (typeof text === 'string' && text.trim()) composed = text;
        } catch (err) {
          composed = null;
        }
      }
      if (composed != null) {
        callInput[field] = composed;
      } else if (
        callInput[field] == null ||
        (typeof callInput[field] === 'string' && !callInput[field].trim())
      ) {
        const summary = summariseVars(vars);
        callInput[field] =
          summary || safeConfig.fallback || 'I could not compose a reply.';
      }
    }

    // Validate against the tool's own zod schema before anything is
    // sent anywhere: this applies the schema's defaults and turns
    // wrong key names / types into a distinct, traceable schema error
    // instead of an opaque remote API failure.
    let validatedInput = callInput;
    if (tool.input && typeof tool.input.parse === 'function') {
      try {
        validatedInput = tool.input.parse(callInput);
      } catch (err) {
        storeResult(step, null);
        steps.push({
          id: step.id,
          name: step.name,
          type: step.type,
          detail: schemaErrorDetail(err),
        });
        return step.next || null;
      }
    }

    const hasCredentials = Object.prototype.hasOwnProperty.call(
      creds,
      toolkit
    );
    try {
      const output = await tool.run(creds[toolkit] || {}, validatedInput);
      storeResult(step, output === undefined ? null : output);
      steps.push({
        id: step.id,
        name: step.name,
        type: step.type,
        detail: `called ${toolkit} — ${catalogName}`,
      });
    } catch (err) {
      const errMessage =
        err && err.message ? err.message : String(err);
      storeResult(step, null);
      if (!hasCredentials && /credential/i.test(errMessage)) {
        // The toolkit was never configured and the tool said so: a
        // normal state for a partially set-up agent, not a failure.
        steps.push({
          id: step.id,
          name: step.name,
          type: step.type,
          detail: 'skipped: credentials not configured',
        });
      } else {
        logger.error('tool.error', {
          step: step.id,
          toolkit,
          catalogName,
          error: errMessage,
        });
        steps.push({
          id: step.id,
          name: step.name,
          type: step.type,
          detail: `error: ${errMessage}`,
        });
      }
    }
    return step.next || null;
  }

  // Record a decision outcome under the shared contract keys, exactly
  // like every other step result: vars[step.id] always, plus
  // vars[step.config.produces] when the step declares one.
  function recordDecision(step, gotoId) {
    storeResult(step, { goto: gotoId || null });
  }

  // One decision step. Returns the chosen step id, or null to end.
  async function runDecisionStep(step) {
    const branches = Array.isArray(step.branches) ? step.branches : [];
    const elseTarget = step.else || null;

    const handlerResult = await callHandler(step);
    if (handlerResult && handlerResult.goto) {
      recordDecision(step, handlerResult.goto);
      steps.push({
        id: step.id,
        name: step.name,
        type: step.type,
        detail: `chose ${handlerResult.goto} (handler)`,
      });
      return handlerResult.goto;
    }

    if (model && branches.length) {
      // Every legal target: the branch gotos plus the else target.
      const targets = [];
      for (const branch of branches) {
        if (branch.goto && !targets.includes(branch.goto)) {
          targets.push(branch.goto);
        }
      }
      if (elseTarget && !targets.includes(elseTarget)) {
        targets.push(elseTarget);
      }
      if (targets.length) {
        try {
          const branchList = branches
            .map((b) => `- If ${b.when}, go to "${b.goto}".`)
            .join('\n');
          const summary = summariseVars(vars);
          const decision = await model.generateObject({
            system:
              'You route a workflow. Pick exactly one target step id from the allowed list.',
            prompt:
              `User message: ${message}\n\n` +
              (summary ? `Information collected so far:\n${summary}\n\n` : '') +
              `Branches:\n${branchList}\n` +
              (elseTarget
                ? `For anything else, go to "${elseTarget}".\n`
                : '') +
              `Allowed targets: ${targets.join(', ')}`,
            schema: z.object({ goto: z.enum(targets) }),
          });
          if (decision && targets.includes(decision.goto)) {
            recordDecision(step, decision.goto);
            steps.push({
              id: step.id,
              name: step.name,
              type: step.type,
              detail: `chose ${decision.goto} (model)`,
            });
            return decision.goto;
          }
        } catch (err) {
          // Fall through to the else target below.
        }
      }
    }

    recordDecision(step, elseTarget || step.next || null);
    steps.push({
      id: step.id,
      name: step.name,
      type: step.type,
      detail: elseTarget
        ? `chose ${elseTarget} (default)`
        : 'no branch chosen',
    });
    return elseTarget || step.next || null;
  }

  // The walk itself: start at the trigger step (else the first step)
  // and follow next / goto pointers until a step ends the chain, a
  // response step with no next finishes, or the loop guard trips.
  let current =
    workflow.find((step) => step.type === 'trigger') || workflow[0] || null;
  let executions = 0;

  while (current) {
    if (executions >= MAX_STEPS) {
      steps.push({
        id: current.id,
        name: current.name,
        type: current.type,
        detail: `stopped: step limit (${MAX_STEPS}) reached`,
      });
      break;
    }
    executions += 1;

    if (current.type === 'trigger') {
      steps.push({
        id: current.id,
        name: current.name,
        type: current.type,
        detail: 'triggered',
      });
      current = current.next ? stepsById.get(current.next) || null : null;
    } else if (current.type === 'tool') {
      const nextId = await runToolStep(current);
      current = nextId ? stepsById.get(nextId) || null : null;
    } else if (current.type === 'decision') {
      const gotoId = await runDecisionStep(current);
      current = gotoId ? stepsById.get(gotoId) || null : null;
    } else if (current.type === 'response') {
      reply = await produceReply();
      // The composed reply is this step's RESULT: store it under the
      // shared contract keys (step id + declared produces name) so a
      // later step — e.g. a send step whose handler reads
      // ctx.vars['<produces>'] — actually receives the composed text
      // instead of falling back to a static literal (FINAL-F1).
      storeResult(current, reply);
      steps.push({
        id: current.id,
        name: current.name,
        type: current.type,
        detail: model ? 'reply generated' : 'talk-only reply (no model key)',
      });
      current = current.next ? stepsById.get(current.next) || null : null;
    } else {
      // Unknown step type: record it and move along the chain rather
      // than stalling the whole run on one bad step.
      steps.push({
        id: current.id,
        name: current.name,
        type: current.type,
        detail: `skipped: unknown step type "${current.type}"`,
      });
      current = current.next ? stepsById.get(current.next) || null : null;
    }
  }

  // A walk that ended without a response step still owes the caller a
  // reply — produced exactly the way a response step would produce it.
  if (reply == null) {
    reply = await produceReply();
  }

  return { reply, steps };
}

module.exports = { runWorkflow };
