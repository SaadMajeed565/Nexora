// Model access for a generated agent: the OPERATOR's own Gemini key,
// never a Nexora platform key. A generated agent is standalone — it runs
// on the key of whoever deployed it, read from the project's own
// environment (the API-key env var, optionally the model-id and
// base-URL env vars). With no key, getModel() returns null and the
// runtime refuses runs with an honest not-ready error — there is no
// silent degraded routing mode anymore.
//
// The surface is a single entry point, runTurn(), which hands the model
// the agent's full tool definitions on EVERY turn and returns either
// final text or the tool calls the model itself selected, plus token
// usage (never discarded — the loop's budget accounting depends on it).
// The loop lives in runner.js; this wrapper owns no routing or policy.
//
// generateText / generateObject are kept as thin compatibility shims
// for any platform-side caller that still expects the old shapes.
const { generateText, Output, tool, stepCountIs } = require('ai');
const { createGoogleGenerativeAI } = require('@ai-sdk/google');

const DEFAULT_MODEL = 'gemini-2.5-flash';

function usageOf(result) {
  const u = (result && (result.usage || result.totalUsage)) || {};
  return {
    inputTokens: u.inputTokens || u.promptTokens || 0,
    outputTokens: u.outputTokens || u.completionTokens || 0,
  };
}

// Translate the loop's message list into AI SDK messages. The loop
// speaks a small dialect: plain { role, content } turns, assistant
// turns carrying toolCalls: [{ id, name, input }], and tool turns
// carrying content: [{ id, name, ok, data?, error? }].
// It may ALSO carry raw SDK messages verbatim (see rawMessagesOf):
// assistant/tool messages whose content is an array of typed SDK
// parts ({ type: 'tool-call' | 'tool-result' | 'text', ... }). Those
// are passed through untouched — their parts can carry provider
// metadata (e.g. Gemini's thoughtSignature in providerOptions) that
// the provider REQUIRES to be echoed back on later turns; rebuilding
// such a turn from plain { id, name, input } fields drops it and the
// next request is rejected (Gemini 3: "Function call is missing a
// thought_signature in functionCall parts").
function isSdkShaped(m) {
  return (
    Array.isArray(m.content) &&
    m.content.length > 0 &&
    m.content.every((p) => p && typeof p === 'object' && typeof p.type === 'string')
  );
}

function toSdkMessages(messages) {
  const out = [];
  for (const m of messages || []) {
    if (!m) continue;
    if (isSdkShaped(m)) {
      // Raw SDK message: append verbatim, provider parts included.
      out.push(m);
    } else if (m.role === 'tool' && Array.isArray(m.content)) {
      out.push({
        role: 'tool',
        content: m.content.map((r) => ({
          type: 'tool-result',
          toolCallId: r.id || 'call',
          toolName: r.name || 'tool',
          output: {
            type: 'json',
            value: r.ok
              ? { ok: true, data: r.data === undefined ? null : r.data }
              : {
                  ok: false,
                  error: r.error || { code: 'tool_error', message: 'tool failed' },
                },
          },
        })),
      });
    } else if (m.role === 'assistant' && Array.isArray(m.toolCalls) && m.toolCalls.length) {
      const parts = [];
      if (m.content) parts.push({ type: 'text', text: String(m.content) });
      for (const c of m.toolCalls) {
        parts.push({
          type: 'tool-call',
          toolCallId: c.id || 'call',
          toolName: c.name,
          input: c.input || {},
        });
      }
      out.push({ role: 'assistant', content: parts });
    } else if (m.role === 'user' || m.role === 'assistant' || m.role === 'system') {
      out.push({ role: m.role, content: String(m.content == null ? '' : m.content) });
    }
  }
  return out;
}

// The raw assistant history messages for a turn, exactly as they must
// be appended to the conversation history: the AI SDK result's
// response.messages (v7: LanguageModelResponseMetadata.messages, an
// array of ResponseMessage), falling back to the accumulated
// responseMessages. Returns null when the (possibly injected fake)
// result carries neither — callers then fall back to reconstructing
// the assistant turn from its plain tool-call fields, as before.
function rawMessagesOf(result) {
  if (!result || typeof result !== 'object') return null;
  const candidates = [
    result.response && result.response.messages,
    result.responseMessages,
    result.finalStep && result.finalStep.response && result.finalStep.response.messages,
  ];
  for (const c of candidates) {
    if (Array.isArray(c) && c.length && c.every((m) => m && typeof m === 'object' && m.role)) {
      return c;
    }
  }
  return null;
}

// createModel({ apiKey?, generateTextImpl? }) -> { runTurn, ... } | null
// Returns null when no key is configured. generateTextImpl is a
// dependency-injection seam for tests (a scripted fake model server
// client); production callers pass nothing.
function createModel(options = {}) {
  const apiKey = options.apiKey || process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  const modelId = process.env.GEMINI_MODEL || DEFAULT_MODEL;
  // Optional base-URL override for the provider endpoint. Default
  // behaviour is identical when it is unset; the override exists as a
  // testability hook so the platform Tester can point the agent at a
  // stub model server instead of the real Gemini API.
  const baseURL = process.env.GEMINI_BASE_URL;
  const google = baseURL
    ? createGoogleGenerativeAI({ apiKey, baseURL })
    : createGoogleGenerativeAI({ apiKey });
  const sdkGenerate = options.generateTextImpl || generateText;

  // runTurn({ system, messages, tools, abortSignal })
  //   tools: [{ id?, name?, description, inputSchema (zod) }]
  // Returns:
  //   { kind: 'final', text, usage, responseMessages }
  //   { kind: 'tool_calls', calls: [{ id, name, input }], text, usage,
  //     responseMessages }
  // responseMessages is the raw SDK history for this turn (or null
  // when the underlying result provides none); the loop appends it
  // verbatim instead of reconstructing the assistant turn, so
  // provider-specific parts (thought signatures) survive the loop.
  async function runTurn({ system, messages, tools = [], abortSignal }) {
    const sdkTools = {};
    for (const t of tools || []) {
      const key = t.id || t.name;
      if (!key || !t.inputSchema) continue;
      sdkTools[key] = tool({
        description: t.description || key,
        inputSchema: t.inputSchema,
      });
    }
    const result = await sdkGenerate({
      model: google(modelId),
      system,
      messages: toSdkMessages(messages),
      tools: sdkTools,
      // One model step per runTurn: the runtime owns the loop so it can
      // enforce max steps / tool calls / token budget / deadline
      // between turns instead of trusting an SDK-internal loop. Tools
      // carry no execute function, so the SDK never runs them itself.
      stopWhen: stepCountIs(1),
      abortSignal,
    });
    const usage = usageOf(result);
    const responseMessages = rawMessagesOf(result);
    const calls = (result.toolCalls || []).map((c, i) => ({
      id: c.toolCallId || `call-${i}`,
      name: c.toolName,
      input: c.input !== undefined ? c.input : c.args || {},
    }));
    if (calls.length) {
      return { kind: 'tool_calls', calls, text: result.text || '', usage, responseMessages };
    }
    return { kind: 'final', text: result.text || '', usage, responseMessages };
  }

  return {
    runTurn,
    // Compatibility shims (old runner shapes). New code uses runTurn.
    async generateText({ system, prompt }) {
      const { text } = await sdkGenerate({
        model: google(modelId),
        system,
        prompt,
      });
      return text;
    },
    async generateObject({ system, prompt, schema }) {
      const { output } = await sdkGenerate({
        model: google(modelId),
        system,
        prompt,
        output: Output.object({ schema }),
      });
      return output;
    },
  };
}

function getModel() {
  return createModel();
}

module.exports = { getModel, createModel };
