// Agent loop for a generated agent (model-in-the-loop runtime).
//
// This replaces the old step-graph runner: there is no workflow walk,
// no pointer chase, and no per-agent handler code is consumed. The
// blueprint's job survives as DATA in agent.config.json — the goal
// brief, the tool list, required config and limits — and execution is
// a loop:
//
//   1. The model receives the system brief (config.goal), the
//      per-sender conversation history and the tool set built from the
//      generated tools manifest (descriptions + zod input schemas).
//   2. It chooses zero, one or many tool calls per step. Each call is
//      validated, executed here (the single tool-execution point, so
//      governance, recipient validation and the write ledger all live
//      in exactly one place), and its result is fed back as a
//      structured result: { ok: true, data } on success or
//      { ok: false, error: { code, message } } on failure — never a
//      null/empty disguise — so the model can adapt, retry
//      differently, choose another tool, ask a clarifying question, or
//      stop and say honestly that it could not do the task.
//   3. The loop ends when the model produces a final reply, or when a
//      hard limit trips.
//
// Hard limits are enforced HERE, in code, between steps (defaults from
// the shared contract; config.limits overrides): maxSteps 8,
// maxToolCalls 12, tokenBudget 20000, deadlineMs 60000. Token usage is
// accumulated from every model response and returned in the run
// result — never discarded.
//
// Outcomes: 'completed' | 'failed' | 'limit_reached'. With no model
// configured the run refuses with outcome 'failed' and a not-ready
// error — there is no talk-only fallthrough routing.
//
// Write safety: within one run, an identical write call (same tool,
// same canonical arguments) is never executed twice — a per-run ledger
// keyed by a deterministic hash returns the first result instead, and
// the hash is recorded in the run trail as the call's idempotency key.
//
// The return value splits audiences: { reply, outcome } is the public
// result; toolCalls / usage / stopReason are the internal trail for
// logs and the platform Tester. server.js serialises only the public
// part (plus ids) to callers.
const crypto = require('crypto');
const logger = require('./logger');

const DEFAULT_LIMITS = {
  maxSteps: 8,
  maxToolCalls: 12,
  tokenBudget: 20000,
  deadlineMs: 60000,
};

// ---------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------

function stableHash(value) {
  return crypto
    .createHash('sha256')
    .update(typeof value === 'string' ? value : canonicalStringify(value))
    .digest('hex')
    .slice(0, 24);
}

// JSON with object keys sorted at every depth, so two argument objects
// that differ only in key order hash identically.
function canonicalStringify(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value === undefined ? null : value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalStringify).join(',')}]`;
  }
  const keys = Object.keys(value).sort();
  return `{${keys
    .map((k) => `${JSON.stringify(k)}:${canonicalStringify(value[k])}`)
    .join(',')}}`;
}

function errorShape(code, message) {
  return { code, message: String(message == null ? code : message) };
}

function errMessage(err) {
  return err && err.message ? err.message : String(err);
}

// ---------------------------------------------------------------------
// Tool-manifest normalisation
//
// The generated src/tools/index.js exports a tools MAP:
//   id -> { id, toolkit, name, description, write,
//           inputSchema (zod), outputSchema (zod|null),
//           run(input, credentials) }
// Older generated projects export { tools: [...], getTool } with the
// catalog shape { toolkit, name, input (zod), output (zod?),
// run(credentials, input) }. Both are normalised to one internal
// shape; the run wrapper remembers which calling convention the tool
// was declared with so arguments are never swapped.
// ---------------------------------------------------------------------

function normaliseTool(idHint, raw) {
  if (!raw || typeof raw !== 'object') return null;
  const runFn =
    typeof raw.run === 'function'
      ? raw.run
      : typeof raw.execute === 'function'
        ? raw.execute
        : null;
  if (!runFn) return null;
  const inputSchema = raw.inputSchema || raw.input || null;
  if (!inputSchema || typeof inputSchema.safeParse !== 'function') return null;
  const id = raw.id || idHint || raw.name;
  if (!id) return null;
  const isNewShape = !!raw.inputSchema;
  return {
    id: String(id),
    toolkit: raw.toolkit || '',
    name: raw.name || String(id),
    description: raw.description || raw.name || String(id),
    write: raw.write === true,
    inputSchema,
    outputSchema: raw.outputSchema || raw.output || null,
    effects: Array.isArray(raw.effects) ? raw.effects : [],
    run: isNewShape
      ? (input, credentials) => runFn(input, credentials)
      : (input, credentials) => runFn(credentials, input),
  };
}

// buildToolSet(toolsModule, config) -> normalised tool list.
// Filters to config.tools when the config declares a list (ids in the
// new shape; { name, toolkit } entries in the old shape), and always
// excludes the WhatsApp webhook-payload parser: it is an ingress
// parser, not a capability the model should call.
function buildToolSet(toolsModule, config) {
  const out = [];
  const seen = new Set();
  const push = (idHint, raw) => {
    const t = normaliseTool(idHint, raw);
    if (!t || seen.has(t.id)) return;
    seen.add(t.id);
    out.push(t);
  };
  if (toolsModule && typeof toolsModule === 'object') {
    const map =
      toolsModule.tools && !Array.isArray(toolsModule.tools)
        ? toolsModule.tools
        : toolsModule.toolsMap && typeof toolsModule.toolsMap === 'object'
          ? toolsModule.toolsMap
          : null;
    if (map) {
      for (const [id, raw] of Object.entries(map)) push(id, raw);
    }
    if (Array.isArray(toolsModule.tools)) {
      for (const raw of toolsModule.tools) push(raw && raw.id, raw);
    }
    if (!map && !Array.isArray(toolsModule.tools)) {
      // The module itself might be the map.
      for (const [id, raw] of Object.entries(toolsModule)) {
        if (raw && typeof raw === 'object' && (raw.run || raw.execute)) {
          push(id, raw);
        }
      }
    }
  }

  let filtered = out;
  const declared = config && Array.isArray(config.tools) ? config.tools : null;
  if (declared && declared.length) {
    const wantedIds = new Set();
    const wantedNames = new Set();
    for (const entry of declared) {
      if (typeof entry === 'string') wantedIds.add(entry);
      else if (entry && typeof entry === 'object') {
        if (entry.id) wantedIds.add(String(entry.id));
        if (entry.name) wantedNames.add(entry.name);
      }
    }
    const subset = out.filter(
      (t) => wantedIds.has(t.id) || wantedNames.has(t.name)
    );
    // Only narrow when the declaration actually matches something; a
    // stale declaration must not silently strip the agent of all tools.
    if (subset.length) filtered = subset;
  }

  return filtered.filter((t) => !isParserTool(t));
}

function isParserTool(t) {
  const label = `${t.id} ${t.name}`.toLowerCase();
  return (
    /read/.test(label) &&
    /message/.test(label) &&
    (t.toolkit === 'whatsapp' || /incoming|webhook|parse/.test(label))
  );
}

// ---------------------------------------------------------------------
// Recipient validation (Blocker: sends attempted to "chat", "alice",
// an email address as a phone number). Checked HERE, before execution,
// for any send-shaped tool call; an invalid recipient is a structured
// tool error back to the model and the call is NOT executed.
// ---------------------------------------------------------------------

const PHONE_RE = /^\+?\d{7,15}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function isSendShaped(tool) {
  const label = `${tool.id} ${tool.name}`.toLowerCase();
  return /send|email|mail|message|notify|alert|post/.test(label) && tool.write;
}

function recipientProblem(tool, input) {
  if (!isSendShaped(tool)) return null;
  const label = `${tool.id} ${tool.name} ${tool.toolkit}`.toLowerCase();
  const fields = ['to', 'recipient', 'phoneNumber', 'phone', 'number'];
  let field = fields.find((f) => input && typeof input[f] === 'string');
  const isEmailTool = /email|mail/.test(label) && !/whatsapp/.test(label);
  if (isEmailTool) {
    const emailField = ['to', 'recipient', 'email', 'address'].find(
      (f) => input && typeof input[f] === 'string'
    );
    if (!emailField) return null;
    const value = input[emailField].trim();
    if (!EMAIL_RE.test(value)) {
      return errorShape(
        'invalid_recipient',
        `Recipient "${value}" is not a valid email address; the message was not sent. Ask the user for a valid email address.`
      );
    }
    return null;
  }
  if (/whatsapp|sms|phone|text/.test(label) || field) {
    if (!field) return null;
    const stripped = input[field].replace(/[\s()-]/g, '');
    if (!PHONE_RE.test(stripped)) {
      return errorShape(
        'invalid_recipient',
        `Recipient "${input[field]}" is not a valid phone number (7-15 digits, optional leading +); the message was not sent. Use the sender's real number from the conversation, or ask for it.`
      );
    }
  }
  return null;
}

// ---------------------------------------------------------------------
// System brief
// ---------------------------------------------------------------------

// The brief may reference operator-supplied config as
// {{config.KEY}} placeholders (declared in config.requiredConfig).
// Substitute each from the environment at run start; a missing var
// leaves the placeholder visible (the server's readiness gate already
// refuses runs in that state, so this never crashes and never invents
// a value).
function substituteConfigPlaceholders(text) {
  if (typeof text !== 'string' || !text.includes('{{config.')) return text;
  return text.replace(/\{\{config\.([A-Za-z_][A-Za-z0-9_]*)\}\}/g, (match, key) => {
    const value = process.env[key];
    return value ? value : match;
  });
}

function buildSystem(config, agentModule) {
  const parts = [];
  const goal =
    (config && typeof config.goal === 'string' && config.goal) ||
    (agentModule && agentModule.systemPrompt) ||
    (config && config.systemPrompt) ||
    '';
  if (goal) parts.push(substituteConfigPlaceholders(goal));
  else if (config && config.description) parts.push(config.description);
  const fallback = config && config.fallback;
  if (fallback) {
    parts.push(`If you cannot complete the task: ${substituteConfigPlaceholders(fallback)}`);
  }
  parts.push(
    'You act by calling the tools provided when they are needed. Tool ' +
      'results come back as structured values: { ok: true, data } when a ' +
      'call succeeded, { ok: false, error } when it failed. A failed call ' +
      'is a failure — never report it as "not found" or as an empty ' +
      'result; adapt, try a different approach, or tell the user honestly ' +
      'that it failed. Only claim a message was sent or a record was ' +
      'created if the corresponding tool call returned ok: true.'
  );
  return parts.join('\n\n');
}

function normaliseHistory(history) {
  if (!Array.isArray(history)) return [];
  return history
    .filter((turn) => turn && typeof turn.content === 'string')
    .map((turn) => ({
      role: turn.role === 'assistant' ? 'assistant' : 'user',
      content: turn.content,
    }));
}

function limitsOf(config) {
  const raw = (config && config.limits) || {};
  const pick = (value, fallback) =>
    typeof value === 'number' && Number.isFinite(value) && value > 0
      ? Math.floor(value)
      : fallback;
  return {
    maxSteps: pick(raw.maxSteps, DEFAULT_LIMITS.maxSteps),
    maxToolCalls: pick(raw.maxToolCalls, DEFAULT_LIMITS.maxToolCalls),
    tokenBudget: pick(raw.tokenBudget, DEFAULT_LIMITS.tokenBudget),
    deadlineMs: pick(
      raw.deadlineMs !== undefined ? raw.deadlineMs : raw.timeoutMs,
      DEFAULT_LIMITS.deadlineMs
    ),
  };
}

// ---------------------------------------------------------------------
// The loop
//
// runAgent({
//   config, tools (tools module or normalised list),
//   credentialsByToolkit | credentials, model, message, history,
//   sender, messageId
// }) -> {
//   reply, outcome: 'completed'|'failed'|'limit_reached',
//   status (alias of outcome), toolCalls (internal trail),
//   usage: { inputTokens, outputTokens, totalTokens }, stopReason,
//   error? { code, message }
// }
// The model is dependency-injected: any object with
// runTurn({ system, messages, tools, abortSignal }) returning
// { kind: 'final', text, usage } or
// { kind: 'tool_calls', calls: [{ id, name|toolId, input }], text, usage }.
// A turn may also carry responseMessages (the SDK's raw assistant
// history messages); when present they are appended to the history
// verbatim and tool results follow as an SDK tool message, so
// provider-specific parts survive — when absent, the assistant turn
// is reconstructed from the plain call fields, as before.
// ---------------------------------------------------------------------

async function runAgent(opts = {}) {
  const config = opts.config || {};
  const limits = limitsOf(config);
  const deadline = Date.now() + limits.deadlineMs;
  const usage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
  const toolCalls = [];
  const deliveredEffects = new Set();

  const addUsage = (u) => {
    if (!u) return;
    usage.inputTokens += u.inputTokens || u.promptTokens || 0;
    usage.outputTokens += u.outputTokens || u.completionTokens || 0;
    usage.totalTokens = usage.inputTokens + usage.outputTokens;
  };

  const model = opts.model || null;
  if (!model || typeof model.runTurn !== 'function') {
    return {
      reply: null,
      outcome: 'failed',
      status: 'failed',
      toolCalls,
      usage,
      stopReason: 'no model configured',
      error: errorShape(
        'not_ready',
        'No model is configured for this agent, so it cannot run. Set the model API key in the environment and restart.'
      ),
    };
  }

  const toolSet = Array.isArray(opts.tools)
    ? opts.tools.map((t) => normaliseTool(t && t.id, t)).filter(Boolean)
    : buildToolSet(opts.tools, config);
  const toolsById = new Map(toolSet.map((t) => [t.id, t]));
  const toolsByName = new Map(toolSet.map((t) => [t.name, t]));
  const credentials =
    opts.credentialsByToolkit || opts.credentials || {};
  const governance = config.governance || {};
  const disabledToolkits = Array.isArray(governance.disabledToolkits)
    ? governance.disabledToolkits
    : [];
  const writePolicy = governance.writePolicy || 'allow';

  let system = buildSystem(config, opts.agentModule);
  if (opts.sender) {
    // The model can only address a send if it knows who it is talking
    // to; the sender is the verified identity the server keyed this
    // run by (webhook payload sender, post-signature, or the /chat
    // body's sender).
    system +=
      `\n\nThe current conversation is with sender "${opts.sender}". ` +
      'When a tool needs a recipient, use this sender unless the user explicitly asks for someone else.';
  }
  const messages = [
    ...normaliseHistory(opts.history),
    { role: 'user', content: String(opts.message == null ? '' : opts.message) },
  ];

  // Per-run executed-writes ledger: hash(toolId + canonical args) ->
  // the first execution's result. An identical write is never run
  // twice within a run.
  const writeLedger = new Map();

  async function executeCall(call) {
    const tool = toolsById.get(call.name) || toolsByName.get(call.name);
    if (!tool) {
      return {
        result: {
          id: call.id,
          name: call.name,
          ok: false,
          error: errorShape('unknown_tool', `Unknown tool: ${call.name}`),
        },
        trail: { toolId: call.name, input: call.input, ok: false, error: 'unknown_tool' },
      };
    }
    const trail = { toolId: tool.id, input: call.input, ok: false };

    // Governance gate — the single tool-execution point, so every path
    // (model choice included) crosses it.
    if (disabledToolkits.includes(tool.toolkit)) {
      const error = errorShape(
        'toolkit_disabled',
        `Toolkit "${tool.toolkit}" is disabled by governance; the call was not executed.`
      );
      trail.error = error.code;
      return { result: { id: call.id, name: tool.id, ok: false, error }, trail };
    }
    if (tool.write && writePolicy !== 'allow') {
      const error = errorShape(
        'write_blocked',
        `Write tool "${tool.name}" is blocked by governance (writePolicy: ${writePolicy}); the call was not executed.`
      );
      trail.error = error.code;
      return { result: { id: call.id, name: tool.id, ok: false, error }, trail };
    }

    // Input contract.
    const parsed = tool.inputSchema.safeParse(call.input || {});
    if (!parsed.success) {
      const issues = parsed.error.issues
        .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
        .join('; ');
      const error = errorShape('invalid_input', `Invalid input for ${tool.id}: ${issues}`);
      trail.error = error.code;
      return { result: { id: call.id, name: tool.id, ok: false, error }, trail };
    }
    const input = parsed.data;

    // Recipient validation before any send-shaped call executes.
    const recipientError = recipientProblem(tool, input);
    if (recipientError) {
      trail.error = recipientError.code;
      return {
        result: { id: call.id, name: tool.id, ok: false, error: recipientError },
        trail,
      };
    }

    // Write ledger / idempotency.
    let idempotencyKey = null;
    if (tool.write) {
      idempotencyKey = stableHash({ tool: tool.id, input });
      trail.idempotencyKey = idempotencyKey;
      const prior = writeLedger.get(idempotencyKey);
      if (prior) {
        trail.ok = prior.ok;
        trail.deduplicated = true;
        if (!prior.ok) trail.error = prior.errorCode;
        return {
          result: {
            id: call.id,
            name: tool.id,
            ok: prior.ok,
            data: prior.data,
            error: prior.error,
            deduplicated: true,
          },
          trail,
        };
      }
    }

    try {
      const creds = credentials[tool.toolkit] || {};
      const output = await tool.run(input, creds);
      // Output contract: a declared output schema is enforced before
      // the model sees the value; a mismatch is a structured error,
      // never a silent misroute into a wrong branch.
      if (tool.outputSchema && typeof tool.outputSchema.safeParse === 'function') {
        const checked = tool.outputSchema.safeParse(output);
        if (!checked.success) {
          const issues = checked.error.issues
            .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
            .join('; ');
          const error = errorShape(
            'output_contract',
            `Tool ${tool.id} returned a value violating its declared output contract: ${issues}`
          );
          trail.error = error.code;
          if (tool.write) {
            writeLedger.set(idempotencyKey, { ok: false, error, errorCode: error.code });
          }
          return { result: { id: call.id, name: tool.id, ok: false, error }, trail };
        }
      }
      for (const effect of tool.effects) deliveredEffects.add(effect);
      if (tool.write && /send|message|notify/.test(`${tool.id} ${tool.name}`.toLowerCase())) {
        deliveredEffects.add('send');
      }
      trail.ok = true;
      if (tool.write) {
        writeLedger.set(idempotencyKey, { ok: true, data: output });
      }
      return {
        result: { id: call.id, name: tool.id, ok: true, data: output },
        trail,
      };
    } catch (err) {
      const error = errorShape('tool_error', errMessage(err));
      trail.error = error.code;
      logger.error('tool.error', { toolId: tool.id, error: error.message });
      if (tool.write) {
        writeLedger.set(idempotencyKey, { ok: false, error, errorCode: error.code });
      }
      return { result: { id: call.id, name: tool.id, ok: false, error }, trail };
    }
  }

  let step = 0;
  while (step < limits.maxSteps) {
    step += 1;
    if (Date.now() > deadline) {
      return {
        reply: null, outcome: 'limit_reached', status: 'limit_reached',
        toolCalls, usage, deliveredEffects: [...deliveredEffects],
        stopReason: `deadline of ${limits.deadlineMs}ms exceeded`,
        error: errorShape('limit_reached', `Run exceeded its deadline of ${limits.deadlineMs}ms.`),
      };
    }
    if (usage.totalTokens >= limits.tokenBudget) {
      return {
        reply: null, outcome: 'limit_reached', status: 'limit_reached',
        toolCalls, usage, deliveredEffects: [...deliveredEffects],
        stopReason: `token budget of ${limits.tokenBudget} exceeded`,
        error: errorShape('limit_reached', `Run exceeded its token budget of ${limits.tokenBudget}.`),
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      Math.max(1, deadline - Date.now())
    );
    let turn;
    try {
      turn = await model.runTurn({
        system,
        messages,
        tools: toolSet.map((t) => ({
          id: t.id,
          name: t.name,
          toolkit: t.toolkit,
          description: t.description,
          inputSchema: t.inputSchema,
        })),
        abortSignal: controller.signal,
      });
    } catch (err) {
      return {
        reply: null, outcome: 'failed', status: 'failed',
        toolCalls, usage, deliveredEffects: [...deliveredEffects],
        stopReason: `model call failed: ${errMessage(err)}`,
        error: errorShape('model_error', errMessage(err)),
      };
    } finally {
      clearTimeout(timer);
    }
    addUsage(turn && turn.usage);

    if (!turn || turn.kind === 'final' || !Array.isArray(turn.calls) || !turn.calls.length) {
      const text = turn && typeof turn.text === 'string' ? turn.text : '';
      return {
        reply: text,
        outcome: 'completed',
        status: 'completed',
        toolCalls,
        usage,
        deliveredEffects: [...deliveredEffects],
        stopReason: 'model produced a final reply',
      };
    }

    const calls = turn.calls.map((c, i) => ({
      id: c.id || `call-${step}-${i}`,
      name: c.name || c.toolId || c.toolName,
      input: c.input !== undefined ? c.input : c.args || {},
    }));
    // Raw-history path: when the model returned the SDK's raw
    // assistant messages for this turn (model.js: responseMessages,
    // from the generateText result's response.messages), append them
    // VERBATIM — never reconstruct the assistant turn from
    // { id, name, input }, which drops provider-specific parts such
    // as Gemini's thoughtSignature and makes the provider reject the
    // next turn. Injected fakes that provide no raw messages keep the
    // reconstruction below, unchanged.
    const rawMessages =
      (Array.isArray(turn.responseMessages) && turn.responseMessages.length && turn.responseMessages) ||
      (Array.isArray(turn.rawMessages) && turn.rawMessages.length && turn.rawMessages) ||
      (turn.response && Array.isArray(turn.response.messages) && turn.response.messages.length && turn.response.messages) ||
      null;
    if (rawMessages) {
      for (const raw of rawMessages) messages.push(raw);
    } else {
      messages.push({ role: 'assistant', content: turn.text || '', toolCalls: calls });
    }

    const results = [];
    for (const call of calls) {
      if (toolCalls.length >= limits.maxToolCalls) {
        return {
          reply: null, outcome: 'limit_reached', status: 'limit_reached',
          toolCalls, usage, deliveredEffects: [...deliveredEffects],
          stopReason: `tool-call limit of ${limits.maxToolCalls} reached`,
          error: errorShape('limit_reached', `Run exceeded its tool-call limit of ${limits.maxToolCalls}.`),
        };
      }
      const { result, trail } = await executeCall(call);
      toolCalls.push(trail);
      results.push(result);
      if (Date.now() > deadline) {
        return {
          reply: null, outcome: 'limit_reached', status: 'limit_reached',
          toolCalls, usage, deliveredEffects: [...deliveredEffects],
          stopReason: `deadline of ${limits.deadlineMs}ms exceeded during tool execution`,
          error: errorShape('limit_reached', `Run exceeded its deadline of ${limits.deadlineMs}ms.`),
        };
      }
    }
    if (rawMessages) {
      // Tool results as a proper SDK tool message, matching the raw
      // assistant message above (typed tool-result parts, same
      // { ok, data } / { ok: false, error } payload shape).
      messages.push({
        role: 'tool',
        content: results.map((r) => ({
          type: 'tool-result',
          toolCallId: r.id || 'call',
          toolName: r.name || 'tool',
          output: {
            type: 'json',
            value: r.ok
              ? { ok: true, data: r.data === undefined ? null : r.data }
              : { ok: false, error: r.error || { code: 'tool_error', message: 'tool failed' } },
          },
        })),
      });
    } else {
      messages.push({ role: 'tool', content: results });
    }
  }

  return {
    reply: null, outcome: 'limit_reached', status: 'limit_reached',
    toolCalls, usage, deliveredEffects: [...deliveredEffects],
    stopReason: `step limit of ${limits.maxSteps} reached without a final reply`,
    error: errorShape('limit_reached', `Run exceeded its step limit of ${limits.maxSteps}.`),
  };
}

// Backwards-compatible name: the old server called runWorkflow. The
// loop IS the workflow now; the alias keeps any platform-side import
// working while returning the new outcome-shaped result.
const runWorkflow = runAgent;

module.exports = {
  runAgent,
  runWorkflow,
  buildToolSet,
  stableHash,
  canonicalStringify,
  recipientProblem,
  DEFAULT_LIMITS,
};
