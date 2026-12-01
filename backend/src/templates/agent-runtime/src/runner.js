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
const { z } = require('zod');

// A workflow with a loop in it must not spin forever: after this many
// step executions the walk stops and the fallback reply is produced.
const MAX_STEPS = 50;

// Cap on how much tool-result text goes into a model prompt, so one
// huge tool result cannot blow up the reply or decision call.
const SUMMARY_LIMIT = 4000;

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

// The tool call input for a step: its config with the reserved
// "produces" key removed (that key names where the RESULT goes, it is
// not a tool argument) and every value substituted.
function buildCallInput(step, vars, input) {
  const config = step.config || {};
  const callInput = {};
  for (const [key, value] of Object.entries(config)) {
    if (key === 'produces') continue;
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

// The prompt for reply composition: the user's message plus whatever
// the tool steps collected, labelled as results (not instructions).
function buildReplyPrompt(message, vars) {
  const summary = summariseVars(vars);
  if (!summary) return message;
  return `${message}\n\nResults collected by the workflow steps:\n${summary}`;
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
// Returns { reply, steps } where steps is the execution trace:
// [{ id, name, type, detail }].
async function runWorkflow({
  config,
  tools,
  credentialsByToolkit,
  agentModule,
  model,
  message,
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
  const input = { message };
  const steps = [];
  let reply = null;

  // Reply composition, shared by response steps and by a walk that ends
  // without one. With a model, the model writes the reply from the
  // message + tool results; a model failure degrades to the talk-only
  // text rather than failing the run. Without a model, talk-only.
  async function produceReply() {
    if (model) {
      try {
        const text = await model.generateText({
          system: buildReplySystem(safeConfig, agent),
          prompt: buildReplyPrompt(message, vars),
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
    const resultKey = (step.config && step.config.produces) || step.id;

    if (!mapping) {
      vars[resultKey] = null;
      steps.push({
        id: step.id,
        name: step.name,
        type: step.type,
        detail: `skipped: no tool mapping for "${blueprintToolName || ''}"`,
      });
      return step.next || null;
    }

    const { toolkit, catalogName } = mapping;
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
      vars[resultKey] = null;
      steps.push({
        id: step.id,
        name: step.name,
        type: step.type,
        detail: `skipped: tool not found (${toolkit}/${catalogName})`,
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
      vars[resultKey] = handlerResult.output;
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

    const hasCredentials = Object.prototype.hasOwnProperty.call(
      creds,
      toolkit
    );
    try {
      const output = await tool.run(creds[toolkit] || {}, callInput);
      vars[resultKey] = output === undefined ? null : output;
      steps.push({
        id: step.id,
        name: step.name,
        type: step.type,
        detail: `called ${toolkit} — ${catalogName}`,
      });
    } catch (err) {
      const errMessage =
        err && err.message ? err.message : String(err);
      vars[resultKey] = null;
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

  // One decision step. Returns the chosen step id, or null to end.
  async function runDecisionStep(step) {
    const branches = Array.isArray(step.branches) ? step.branches : [];
    const elseTarget = step.else || null;

    const handlerResult = await callHandler(step);
    if (handlerResult && handlerResult.goto) {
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
