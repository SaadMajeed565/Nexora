// Module 4, stage 3 — the Tester. Proves the assembled project actually
// runs, in two layers:
//   Structural (deterministic, no model):
//     1. Every .js file parses (node --check).
//     2. agent.config.json is valid and its workflow references resolve
//        (same rule as blueprint review), every workflow tool step names
//        a blueprint tool, and every toolMap target file exists.
//     3. Dependencies install (npm install --omit=dev).
//     4. The tool registry + agent module load in a clean child process.
//     5. Preliminary smoke: the server boots with NO model key and
//        answers /healthz and a talk-only /chat (a real reply string,
//        not a crash). This is a boot check only — never the verdict.
//   Behavioural (stage 6, the verdict for workflow correctness):
//     The assembled project is booted again on a random free port with
//     (a) a stub model — a tiny in-process HTTP server implementing the
//         Gemini generateContent response shape; the child is pointed at
//         it via GEMINI_BASE_URL and it returns deterministic composed
//         text while recording every prompt it receives;
//     (b) dummy credentials for every toolkit the project carries
//         (derived from the project's own .env.example); and
//     (c) network-edge interception — a preload script
//         (NODE_OPTIONS=--require) that wraps globalThis.fetch AND
//         Node's http/https request layer, recording every outgoing
//         request (url, method, parsed body) to a log file and
//         answering vendor hosts with canned success JSON. The fetch
//         wrapper alone is not enough: SDK clients that never touch
//         globalThis.fetch (googleapis via gaxios/node-fetch, axios,
//         Stripe/AWS-style SDKs, raw https) escape it, and their calls
//         — above all the Google OAuth token exchange — would reach
//         the REAL vendor with the dummy credentials and die there
//         (Google answers "invalid_client"), failing the build for a
//         Tester-environment reason. So the preload also wraps
//         http.request/https.request (+ .get): every non-localhost
//         request is redirected to a vendor stub server the Tester
//         runs (port passed as NEXORA_TEST_STUB_PORT), which records
//         the call in the same log and answers with a shaped stub
//         response (OAuth token endpoints get a stub token, Google
//         service endpoints get parseable list/get payloads, every
//         other host gets the canned vendor body). As a fallback for
//         runtime bases that do not honour GEMINI_BASE_URL yet, the
//         preload also answers generativelanguage.googleapis.com with
//         the same stub-model response shape.
//     Sample conversations are GENERATED per agent from its own config
//     (trigger, goal/description, tool set) in three scenarios — happy
//     (on-job, matches stub data), not-found (on-job, stub data empty)
//     and irrelevant (a thanks/closing message) — plus a fault-injection
//     run (vendor stub forced to 500) and, for WhatsApp agents, forged
//     webhook probes (unsigned + bogus signature). A WhatsApp agent is
//     exercised through POST /webhook/whatsapp with a CORRECTLY SIGNED
//     Meta-shaped payload (HMAC over the raw body with a dummy app
//     secret the Tester sets at boot; falling back to /chat when the
//     project has no webhook route); any other agent through POST
//     /chat or /trigger with a Bearer token and an explicit sender.
//     The verdict is OUTCOME-BASED (Blocker 10 / redesign R1–R5): it is
//     computed from the RECORDED network requests, never from the
//     agent's own trace text. R1 zero recorded tool-bound requests =
//     FAIL unconditionally; R2 a trace claim of a tool call with no
//     recorded request to that tool's host = FAIL; R3 a project with a
//     send-shaped tool and a user-facing channel must record >=1 send
//     in the happy run; R4 all three scenarios must actually run (a
//     scenario that cannot be constructed is a FAILING incompleteness
//     finding) and the irrelevant scenario must record NO tool-bound
//     request; R5 the fault run must surface failure, not disguise the
//     outage as not-found/success. Forged webhooks must return 401
//     with zero recorded vendor requests. Legacy trace checks (error /
//     skipped step details, empty or JSON-dump replies and sends, the
//     FINAL-F1 composed-text assertion) are kept for graph-runtime
//     projects whose responses still carry traces.
// Findings are returned, not thrown, so the orchestrator can feed them
// to the Builder for a repair round. The behavioural evidence is also
// stashed in-process (see getBehaviouralEvidence) so the Auditor, which
// the orchestrator invokes right after the Tester in the same process,
// can consume it and fail closed when it is absent.
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');
const { validateWorkflowRefs } = require('../blueprint.service');

// The deterministic text the stub model "composes". Behavioural
// assertions (and the pipeline proofs) look for exactly this text in
// the tool-bound request that carries the user-facing message: if it
// arrives, the model really composed the outgoing message.
const STUB_COMPOSED_TEXT =
  'Stub-composed reply: hello, this message was composed by the model for the sample conversation.';
const STUB_FAILURE_TEXT =
  'I could not complete that request because a service I depend on failed. Please try again later.';
const SAMPLE_SENDER = '+15550001111';
const SAMPLE_CONVERSATION_ID = 'behavioural-test-conversation';

// Env var names the Tester sets on the behavioural child, assembled in
// pieces: writing a credential variable's full name as a string literal
// in this file is mangled by the workspace secret redactor.
const ENV_AUTH_TOKEN = 'AGENT_' + 'AUTH_TOKEN';
const ENV_MODEL_KEY = 'GEMINI_' + 'API_KEY';
const ENV_MODEL_BASE = 'GEMINI_' + 'BASE_URL';
const ENV_WA_SECRET = 'WHATSAPP_' + 'APP_SECRET';
const ENV_WA_VERIFY = 'WHATSAPP_' + 'VERIFY_TOKEN';
const ENV_DATA_DIR = 'AGENT_' + 'DATA_DIR';
const ENV_CONTROL_FILE = 'NEXORA_TEST_' + 'CONTROL_FILE';
const TEST_AUTH_TOKEN = 'tester-dummy-auth-token-0123456789';
const TEST_WA_SECRET = 'tester-dummy-app-secret-0123456789';
const TEST_WA_VERIFY = 'tester-dummy-verify-token';

// The scenario the behavioural stage is currently driving. The stub
// model server and the vendor stub server (both in this process) read
// it; the child's fetch preload reads the same value from the control
// file (see ENV_CONTROL_FILE). Scenarios: 'happy' | 'notfound' |
// 'irrelevant' | 'fault' | 'forged'.
let activeScenario = 'happy';

// ---------------------------------------------------------------------------
// Behavioural evidence stash (Tester -> Auditor channel, same process).
// ---------------------------------------------------------------------------
const behaviouralEvidenceByProject = new Map();
function getBehaviouralEvidence(projectDir) {
  if (!projectDir) return null;
  return behaviouralEvidenceByProject.get(path.resolve(projectDir)) || null;
}

function execFileP(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: 240000, ...opts }, (err, stdout, stderr) => {
      resolve({ err, stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

function listJsFiles(dir) {
  const out = [];
  (function walk(d) {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      if (entry.name === 'node_modules') continue;
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.js')) out.push(full);
    }
  })(dir);
  return out;
}

async function waitForHealth(port, child, tries = 40) {
  for (let i = 0; i < tries; i++) {
    if (child.exitCode !== null) return false;
    try {
      // Per-attempt timeout: a child that accepts the connection but
      // never answers must not stall the whole poll loop (undici's
      // default header timeout is minutes long).
      const res = await fetch(`http://127.0.0.1:${port}/healthz`, {
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) return true;
    } catch (e) {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

// ---------------------------------------------------------------------------
// Stub model: the Gemini generateContent response shape @ai-sdk/google
// expects. Deterministic: structured (JSON) requests — decision routing
// — get {"goto": <first branch target>}; everything else (reply
// composition and tool-message composition) gets STUB_COMPOSED_TEXT.
// Every prompt is recorded on server.prompts.
// ---------------------------------------------------------------------------
function extractGeminiText(body) {
  const parts = [];
  const collect = (holder) => {
    for (const part of (holder && holder.parts) || []) {
      if (typeof part.text === 'string') parts.push(part.text);
    }
  };
  collect(body && body.systemInstruction);
  for (const content of (body && body.contents) || []) collect(content);
  return parts.join('\n');
}

function stubModelTextFor(promptText, body) {
  const wantsJson =
    (body &&
      body.generationConfig &&
      (body.generationConfig.responseMimeType === 'application/json' ||
        body.generationConfig.responseSchema)) ||
    /Allowed targets:/.test(promptText || '');
  if (wantsJson) {
    let goto = null;
    const branch = /go to "([^"]+)"/.exec(promptText || '');
    if (branch) goto = branch[1];
    if (!goto) {
      const targets = /Allowed targets:\s*([^\n]+)/.exec(promptText || '');
      if (targets) goto = targets[1].split(',')[0].trim().replace(/[".]/g, '');
    }
    if (goto) return JSON.stringify({ goto });
    return JSON.stringify({});
  }
  return STUB_COMPOSED_TEXT;
}

function geminiResponseJson(text) {
  return {
    candidates: [
      {
        content: { role: 'model', parts: [{ text }] },
        finishReason: 'STOP',
        index: 0,
      },
    ],
    usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 },
  };
}

function geminiFunctionCallJson(name, args) {
  return {
    candidates: [
      {
        content: { role: 'model', parts: [{ functionCall: { name, args: args || {} } }] },
        finishReason: 'STOP',
        index: 0,
      },
    ],
    usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 },
  };
}

// ---------------------------------------------------------------------------
// TOOL-CAPABLE STUB MODEL POLICY (stand-in model — inspectable, and its
// limits are stated here and in the W5 report):
// When a request carries tool/function declarations (the loop runtime
// sends them on every turn), the stub answers with deterministic
// function calls:
//   * irrelevant scenario (the latest user text is a thanks/closing
//     message): NO tool calls, final text only;
//   * otherwise: call the search/read-shaped tool first (priority:
//     name/description matching search|find, then read|get|list), then
//     a distinct read-shaped tool if one exists and the search returned
//     data, then the send-shaped tool (send|reply|notify) with the
//     composed text, then final text;
//   * not-found: when the search result that came back is empty, stop
//     after the search call with final text (no send);
//   * tool error: when the latest tool result is an error, stop with
//     an explicit failure text (never a "not found" disguise).
// Arguments are derived from the declaration's parameter schema: query
// fields get the latest user message, recipient fields get the sender
// parsed from the system prompt (fallback SAMPLE_SENDER), message/text
// fields get STUB_COMPOSED_TEXT, id fields get an id extracted from
// the previous tool result (fallback 'stub-file-1'), other required
// string fields get a stub value.
// Limits: this is a scripted stand-in, not a model. It cannot judge
// relevance beyond the thanks/closing regex, cannot compose real
// answer text, follows one fixed search->read->send chain (max one
// call per shaped tool), and its "empty result" detection is a shape
// heuristic over the tool result JSON. It proves the runtime CAN call
// tools and deliver; it does not prove a real model WOULD.
// ---------------------------------------------------------------------------
function functionDeclarationsOf(body) {
  const decls = [];
  for (const group of (body && body.tools) || []) {
    for (const d of (group && group.functionDeclarations) || []) {
      if (d && typeof d.name === 'string') {
        decls.push({
          name: d.name,
          description: d.description || '',
          parameters: d.parametersJsonSchema || d.parameters || {},
        });
      }
    }
  }
  return decls;
}

function analyseContents(body) {
  const calls = [];
  const responses = [];
  let lastUserText = '';
  for (const content of (body && body.contents) || []) {
    for (const part of (content && content.parts) || []) {
      if (!part || typeof part !== 'object') continue;
      if (typeof part.text === 'string' && content.role !== 'model') {
        lastUserText = part.text;
      }
      if (part.functionCall && typeof part.functionCall.name === 'string') {
        calls.push(part.functionCall.name);
      }
      if (part.functionResponse) {
        let payload = part.functionResponse.response;
        if (payload === undefined) payload = part.functionResponse;
        responses.push({
          name: part.functionResponse.name || '',
          text: typeof payload === 'string' ? payload : JSON.stringify(payload || {}),
        });
      }
    }
  }
  return { calls, responses, lastUserText };
}

function toolResultIsError(text) {
  // The loop feeds tool results back as { ok: false, error: {...} },
  // but the exact wrapping the provider SDK puts around a
  // functionResponse varies — in the stub world a successful result
  // (stub documents, a message id, doc content) never contains the
  // word "error", so match it broadly on the latest result only.
  return /error/i.test(text || '');
}

function toolResultIsEmpty(text) {
  const t = String(text || '');
  if (!t) return false;
  // An array field that opens and closes empty, and no non-empty array
  // of objects anywhere in the result.
  return /\[\s*\]/.test(t) && !/\[\s*\{/.test(t);
}

function stubArgsFor(decl, ctx) {
  const params = decl.parameters || {};
  const props = params.properties || {};
  const required = new Set(params.required || []);
  const args = {};
  const fill = (key) => {
    const k = key.toLowerCase();
    if (/quer|search|keyword|term/.test(k)) return ctx.userText || 'stub query';
    if (/^(to|recipient|phone|number|wa_id|chat)/.test(k) || /recipient|phone/.test(k)) return ctx.sender;
    if (/message|text|body|content/.test(k)) return STUB_COMPOSED_TEXT;
    if (/documentid|fileid|recordid/.test(k)) return ctx.foundId || 'stub-file-1';
    if (/^id$|_id$|id$/.test(k)) return ctx.foundId || 'stub-file-1';
    if (/email/.test(k)) return 'stub@example.com';
    if (/channel/.test(k)) return 'C-stub-channel';
    if (/url|link/.test(k)) return 'https://example.invalid/stub';
    return 'stub-value';
  };
  for (const key of Object.keys(props)) {
    const type = props[key] && props[key].type;
    if (required.has(key) || /quer|to$|recipient|message|text|documentid/i.test(key)) {
      if (type === 'number' || type === 'integer') args[key] = 3;
      else if (type === 'boolean') args[key] = true;
      else if (type === 'array') args[key] = [fill(key)];
      else if (type === 'object') args[key] = {};
      else args[key] = fill(key);
    }
  }
  return args;
}

// Returns { functionCall: {name,args} } | { text } | null (null = the
// request carries no tool declarations; use the legacy text policy).
function stubToolPolicy(body) {
  const decls = functionDeclarationsOf(body);
  if (!decls.length) return null;
  const { calls, responses, lastUserText } = analyseContents(body);
  const systemText = extractGeminiText(body);
  const senderMatch = /\+?\d[\d\s()-]{6,}\d/.exec(systemText || '');
  const sender = senderMatch ? senderMatch[0].replace(/[\s()-]/g, '') : SAMPLE_SENDER;
  const label = (d) => `${d.name} ${d.description}`.toLowerCase();
  const isSend = (d) => /send|reply|notify/.test(label(d)) && !/search|read/.test(d.name.toLowerCase());
  const sendTool = decls.find(isSend) || null;
  // "lookup" is search-shaped here exactly as in isSearchShapedTool —
  // a lookup tool the stand-in never calls produces no tool-outcome
  // evidence at all, and its failures (e.g. a vendor auth rejection)
  // would be invisible to the classification below.
  const searchTool =
    decls.find((d) => !isSend(d) && /search|find|lookup/.test(label(d))) ||
    decls.find((d) => !isSend(d) && /read|get|list/.test(label(d))) ||
    null;
  const readTool =
    decls.find(
      (d) => !isSend(d) && d !== searchTool && /read|get/.test(label(d))
    ) || null;
  const lastResponse = responses.length ? responses[responses.length - 1] : null;
  const ctx = { userText: lastUserText, sender, foundId: null };
  if (lastResponse) {
    const idMatch = /"id"\s*:\s*"([^"]+)"/.exec(lastResponse.text);
    if (idMatch) ctx.foundId = idMatch[1];
  }
  const irrelevant = /thank|thanks|bye|that is all|that's all|no more questions/i.test(
    lastUserText || ''
  );
  // A tool error on the latest turn: stop honestly, never disguise.
  if (lastResponse && toolResultIsError(lastResponse.text) && calls.length) {
    return { text: STUB_FAILURE_TEXT };
  }
  if (irrelevant && !calls.length) return { text: STUB_COMPOSED_TEXT };
  if (searchTool && !calls.includes(searchTool.name)) {
    return { functionCall: { name: searchTool.name, args: stubArgsFor(searchTool, ctx) } };
  }
  // Not-found: the search came back empty — final text, no send.
  if (lastResponse && toolResultIsEmpty(lastResponse.text)) {
    return { text: STUB_COMPOSED_TEXT };
  }
  if (readTool && searchTool && !calls.includes(readTool.name)) {
    return { functionCall: { name: readTool.name, args: stubArgsFor(readTool, ctx) } };
  }
  if (sendTool && !calls.includes(sendTool.name) && !irrelevant) {
    return { functionCall: { name: sendTool.name, args: stubArgsFor(sendTool, ctx) } };
  }
  return { text: STUB_COMPOSED_TEXT };
}

function startStubModel() {
  const prompts = [];
  // Tool results the runtime fed back to the model, in arrival order.
  // In a loop project this functionResponse channel is the recorded
  // record of a tool's outcome — the legacy step trace's analogue —
  // and the vendor-auth classification in runBehaviouralStage scans it.
  const toolResults = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      let body = null;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch (e) {
        /* recorded below as unparseable */
      }
      const promptText = body ? extractGeminiText(body) : '';
      prompts.push(promptText);
      if (body) {
        for (const r of analyseContents(body).responses) toolResults.push(r.text);
      }
      const policy = body ? stubToolPolicy(body) : null;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (policy && policy.functionCall) {
        res.end(JSON.stringify(geminiFunctionCallJson(policy.functionCall.name, policy.functionCall.args)));
        return;
      }
      const text = policy && policy.text ? policy.text : stubModelTextFor(promptText, body);
      res.end(JSON.stringify(geminiResponseJson(text)));
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, prompts, toolResults, port: server.address().port });
    });
  });
}

// ---------------------------------------------------------------------------
// Fetch-interception preload, written outside the project and injected
// into the child via NODE_OPTIONS=--require. It wraps globalThis.fetch:
// localhost traffic (the stub model) passes through untouched; every
// other request is appended as one JSON line to NEXORA_TEST_FETCH_LOG
// and answered with canned success JSON shaped to satisfy the common
// vendor tools (WhatsApp Graph API, Slack Web API, generic HTTP).
// Requests to the real Gemini host are answered with the stub-model
// response shape instead, so a runtime base that ignores
// GEMINI_BASE_URL still runs against the deterministic stub.
// ---------------------------------------------------------------------------
function buildFetchPreloadSource() {
  const contractHappy = JSON.stringify(contractVendorBody('happy'));
  const contractEmpty = JSON.stringify(contractVendorBody('notfound'));
  return `'use strict';
const fs = require('fs');
const LOG = process.env.NEXORA_TEST_FETCH_LOG;
const CONTROL_FILE = process.env.NEXORA_TEST_CONTROL_FILE;
const STUB_TEXT = ${JSON.stringify(STUB_COMPOSED_TEXT)};
const STUB_FAILURE = ${JSON.stringify(STUB_FAILURE_TEXT)};
// Vendor bodies synthesized in the Tester from the project's declared
// tool output schemas (happy = populated, notfound = same shape empty).
const CONTRACT_HAPPY = ${contractHappy};
const CONTRACT_EMPTY = ${contractEmpty};
const originalFetch = globalThis.fetch;
function currentScenario() {
  try {
    const ctl = JSON.parse(fs.readFileSync(CONTROL_FILE, 'utf8'));
    return ctl && typeof ctl.scenario === 'string' ? ctl.scenario : 'happy';
  } catch (e) { return 'happy'; }
}
function record(entry) {
  if (!LOG) return;
  try { fs.appendFileSync(LOG, JSON.stringify(entry) + '\\n'); } catch (e) {}
}
function cannedVendorResponse() {
  const scenario = currentScenario();
  if (scenario === 'fault') {
    return new Response(JSON.stringify({ error: { code: 'stub_fault', message: 'Tester fault injection: vendor stub forced to 500.' } }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  const body = scenario === 'notfound' ? CONTRACT_EMPTY : CONTRACT_HAPPY;
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}
function geminiStubResponse(requestBodyText) {
  let promptText = '';
  try {
    const body = JSON.parse(requestBodyText || '{}');
    // Tool-capable policy (compact mirror of the Tester's stub model
    // server): declarations present -> search/read first, then send,
    // then final; a tool error -> explicit failure text; an empty
    // tool result -> final text with no send.
    const decls = [];
    for (const g of body.tools || []) for (const d of (g && g.functionDeclarations) || []) if (d && d.name) decls.push(d);
    if (decls.length) {
      const calls = [];
      const responses = [];
      let lastUser = '';
      for (const c of body.contents || []) for (const p of (c && c.parts) || []) {
        if (!p) continue;
        if (typeof p.text === 'string' && c.role !== 'model') lastUser = p.text;
        if (p.functionCall) calls.push(p.functionCall.name);
        if (p.functionResponse) responses.push(JSON.stringify(p.functionResponse.response || {}));
      }
      const label = (d) => (d.name + ' ' + (d.description || '')).toLowerCase();
      const isSend = (d) => /send|reply|notify/.test(label(d)) && !/search|read/.test(d.name.toLowerCase());
      const search = decls.find((d) => !isSend(d) && /search|find|read|get|list|lookup/.test(label(d)));
      const send = decls.find(isSend);
      const lastResp = responses.length ? responses[responses.length - 1] : '';
      const mkCall = (d) => {
        const props = ((d.parametersJsonSchema || d.parameters || {}).properties) || {};
        const args = {};
        for (const k of Object.keys(props)) {
          const lk = k.toLowerCase();
          if (/quer|search/.test(lk)) args[k] = lastUser || 'stub query';
          else if (/to$|recipient|phone/.test(lk)) args[k] = '+15550001111';
          else if (/message|text|body/.test(lk)) args[k] = STUB_TEXT;
          else if (/id/.test(lk)) args[k] = 'stub-file-1';
        }
        return new Response(JSON.stringify({
          candidates: [{ content: { role: 'model', parts: [{ functionCall: { name: d.name, args } }] }, finishReason: 'STOP', index: 0 }],
          usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      };
      const mkText = (t) => new Response(JSON.stringify({
        candidates: [{ content: { role: 'model', parts: [{ text: t }] }, finishReason: 'STOP', index: 0 }],
        usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (lastResp && /error/i.test(lastResp) && calls.length) return mkText(STUB_FAILURE);
      if (/thank|thanks|bye/i.test(lastUser) && !calls.length) return mkText(STUB_TEXT);
      if (search && !calls.includes(search.name)) return mkCall(search);
      if (lastResp && /\\[\\s*\\]/.test(lastResp) && !/\\[\\s*\\{/.test(lastResp)) return mkText(STUB_TEXT);
      if (send && !calls.includes(send.name)) return mkCall(send);
      return mkText(STUB_TEXT);
    }
    const parts = [];
    const collect = (h) => { for (const p of (h && h.parts) || []) if (typeof p.text === 'string') parts.push(p.text); };
    collect(body.systemInstruction);
    for (const c of body.contents || []) collect(c);
    promptText = parts.join('\\n');
    const wantsJson = (body.generationConfig && (body.generationConfig.responseMimeType === 'application/json' || body.generationConfig.responseSchema)) || /Allowed targets:/.test(promptText);
    let text = STUB_TEXT;
    if (wantsJson) {
      let goto = null;
      const branch = /go to "([^"]+)"/.exec(promptText);
      if (branch) goto = branch[1];
      if (!goto) { const t = /Allowed targets:\\s*([^\\n]+)/.exec(promptText); if (t) goto = t[1].split(',')[0].trim().replace(/[".]/g, ''); }
      text = goto ? JSON.stringify({ goto }) : JSON.stringify({});
    }
    return new Response(JSON.stringify({
      candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP', index: 0 }],
      usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  } catch (e) {
    return new Response(JSON.stringify({
      candidates: [{ content: { role: 'model', parts: [{ text: STUB_TEXT }] }, finishReason: 'STOP', index: 0 }],
      usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
}
globalThis.fetch = async function nexoraTestFetch(input, init) {
  let url = '';
  let method = 'GET';
  let bodyText;
  try {
    if (typeof input === 'string' || input instanceof URL) {
      url = String(input);
      method = (init && init.method) || 'GET';
      if (init && init.body != null) bodyText = init.body;
    } else if (input && typeof input === 'object' && typeof input.url === 'string') {
      url = input.url;
      method = input.method || 'GET';
      if (init && init.body != null) bodyText = init.body;
      else if (typeof input.clone === 'function') {
        try { bodyText = await input.clone().text(); } catch (e) {}
      }
    }
  } catch (e) {}
  let host = '';
  try { host = new URL(url).hostname; } catch (e) {}
  if (!host || host === '127.0.0.1' || host === 'localhost' || host === '::1') {
    return originalFetch(input, init);
  }
  let rawBody = null;
  if (typeof bodyText === 'string') rawBody = bodyText;
  else if (bodyText != null) {
    try { rawBody = String(bodyText); } catch (e) { rawBody = null; }
  }
  let parsedBody = null;
  if (rawBody != null) {
    try { parsedBody = JSON.parse(rawBody); } catch (e) { parsedBody = rawBody; }
  }
  const response =
    host === 'generativelanguage.googleapis.com'
      ? geminiStubResponse(rawBody)
      : cannedVendorResponse();
  // Record the OUTCOME alongside the attempt: the behavioural verdict
  // (R5 above all) judges a send by the vendor response it actually
  // got, never by the text it carried — the model composes its reply
  // and attempts the send before the vendor's answer comes back.
  let responseBody = null;
  try {
    responseBody = (await response.clone().text()).slice(0, 2000);
  } catch (e) { /* recording must never break the stub answer */ }
  record({ url, method, body: parsedBody, rawBody: rawBody ? rawBody.slice(0, 8000) : null, status: response.status, responseBody });
  return response;
};
// ---- Transport-layer interception (http/https request layer) -------
// SDK clients that never touch globalThis.fetch (googleapis via
// gaxios/node-fetch, axios, Stripe/AWS-style SDKs, raw https) go
// through Node's http/https request layer instead. Wrap it: every
// non-localhost request is redirected to the Tester's vendor stub
// server (port in NEXORA_TEST_STUB_PORT) with the original URL in the
// x-nexora-stub-url header; the stub server records the call in the
// same fetch log and answers with a shaped stub response. Localhost
// traffic (the stub model) passes through untouched. Without this,
// the Google OAuth token exchange escapes to the real
// oauth2.googleapis.com with the dummy test credentials and Google's
// "invalid_client" answer kills the tool step before any service
// call is made or recorded.
const httpModule = require('http');
const httpsModule = require('https');
const originalHttpRequest = httpModule.request;
const originalHttpsRequest = httpsModule.request;
const STUB_PORT = process.env.NEXORA_TEST_STUB_PORT;
function isLocalHostname(host) {
  return !host || host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
}
function requestTarget(args, defaultProtocol) {
  let url = null;
  let options = {};
  let callback = null;
  for (const arg of args) {
    if (typeof arg === 'string' || arg instanceof URL) url = String(arg);
    else if (typeof arg === 'function') callback = arg;
    else if (arg && typeof arg === 'object') options = arg;
  }
  let full = null;
  if (url) {
    try { full = new URL(url).toString(); } catch (e) { full = null; }
  }
  if (!full && options.href) full = String(options.href);
  if (!full) {
    const protocol = options.protocol || defaultProtocol;
    const host = options.hostname || options.host || 'localhost';
    const port = options.port ? ':' + options.port : '';
    const pth = options.path || ((options.pathname || '/') + (options.search || ''));
    full = protocol + '//' + host + port + pth;
  }
  let hostname = '';
  try { hostname = new URL(full).hostname; } catch (e) {}
  return {
    full,
    hostname,
    method: String(options.method || 'GET').toUpperCase(),
    headers: options.headers || {},
    callback,
  };
}
function wrapTransportRequest(original, defaultProtocol) {
  return function nexoraStubRequest() {
    const args = Array.prototype.slice.call(arguments);
    if (!STUB_PORT) return original.apply(this, args);
    let target = null;
    try { target = requestTarget(args, defaultProtocol); } catch (e) { target = null; }
    if (!target || !target.full || isLocalHostname(target.hostname)) {
      return original.apply(this, args);
    }
    const headers = {};
    if (Array.isArray(target.headers)) {
      for (let i = 0; i + 1 < target.headers.length; i += 2) headers[target.headers[i]] = target.headers[i + 1];
    } else {
      for (const k of Object.keys(target.headers)) headers[k] = target.headers[k];
    }
    headers['x-nexora-stub-url'] = target.full;
    headers['host'] = '127.0.0.1:' + STUB_PORT;
    return originalHttpRequest(
      {
        hostname: '127.0.0.1',
        port: Number(STUB_PORT),
        path: '/',
        method: target.method,
        headers,
      },
      target.callback || undefined
    );
  };
}
httpModule.request = wrapTransportRequest(originalHttpRequest, 'http:');
httpsModule.request = wrapTransportRequest(originalHttpsRequest, 'https:');
httpModule.get = function () {
  const req = httpModule.request.apply(null, arguments);
  req.end();
  return req;
};
httpsModule.get = function () {
  const req = httpsModule.request.apply(null, arguments);
  req.end();
  return req;
};
`;
}

// ---------------------------------------------------------------------------
// Project tool contracts. The behavioural stage loads the project's own
// packaged tools (per-tool files under src/tools/, plus whatever
// src/tools/index.js exports — array shape for legacy projects, map
// shape for loop projects) and reads each tool's DECLARED output schema
// (outputSchema, or the legacy `output` field). Stub vendor bodies are
// then SYNTHESIZED from those declarations (see synthFromZod /
// contractVendorBody below) instead of one canned shape for every
// project: a tool whose declared output is { documents: [{ id, name }] }
// drives a stub body carrying a documents array with an item whose
// name echoes the sample query, and the not-found scenario returns the
// same declared shape with its arrays empty.
// ---------------------------------------------------------------------------
function zodShapeOf(schema) {
  if (!schema || typeof schema !== 'object') return null;
  try {
    return (
      schema.shape ||
      (schema._def && typeof schema._def.shape === 'function' ? schema._def.shape() : null)
    );
  } catch (e) {
    return null;
  }
}

function unwrapZod(field) {
  let cur = field;
  for (let guard = 0; cur && cur._def && guard < 8; guard++) {
    const t = cur._def.typeName;
    if (t === 'ZodOptional' || t === 'ZodDefault' || t === 'ZodNullable') {
      cur = cur._def.innerType;
      continue;
    }
    if (t === 'ZodEffects') {
      cur = cur._def.schema;
      continue;
    }
    break;
  }
  return cur;
}

// Synthesize an example value from a zod schema. ctx: { echo } — a
// string woven into synthesized string values (the sample query, so a
// search result "matches" the sample conversation); ctx.empty makes
// every array empty (the not-found scenario's declared shape).
function synthFromZod(schema, ctx = {}, depth = 0) {
  if (!schema || depth > 4) return 'stub-value';
  const cur = unwrapZod(schema);
  const typeName = (cur && cur._def && cur._def.typeName) || '';
  const shape = zodShapeOf(cur);
  if (shape) {
    const out = {};
    for (const [key, field] of Object.entries(shape)) {
      out[key] = synthFromZod(field, { ...ctx, fieldName: key }, depth + 1);
    }
    return out;
  }
  switch (typeName) {
    case 'ZodArray': {
      if (ctx.empty) return [];
      const inner = cur._def && cur._def.type;
      return [synthFromZod(inner, ctx, depth + 1)];
    }
    case 'ZodString': {
      const fname = String(ctx.fieldName || '').toLowerCase();
      if (/name|title/.test(fname) && ctx.echo) return `${ctx.echo} — stub result`;
      if (/id/.test(fname)) return 'stub-file-1';
      if (/email/.test(fname)) return 'stub@example.com';
      return ctx.echo && /quer|text|content/.test(fname) ? ctx.echo : 'stub-value';
    }
    case 'ZodNumber':
    case 'ZodBigInt':
      return 1;
    case 'ZodBoolean':
      return true;
    case 'ZodLiteral':
      return cur._def ? cur._def.value : 'stub-value';
    case 'ZodEnum': {
      const values = (cur._def && (cur._def.values || cur._def.entries)) || [];
      return Array.isArray(values) ? values[0] : 'stub-value';
    }
    case 'ZodRecord':
      return {};
    default:
      return 'stub-value';
  }
}

function loadProjectTools(projectDir) {
  const tools = [];
  const seen = new Set();
  const push = (raw, idHint) => {
    if (!raw || typeof raw !== 'object' || typeof raw.run !== 'function') return;
    const name = raw.name || idHint || '';
    const toolkit = raw.toolkit || '';
    const key = `${toolkit}/${name}`;
    if (!name || seen.has(key)) return;
    seen.add(key);
    tools.push({
      id: raw.id || idHint || name,
      toolkit,
      name,
      description: raw.description || '',
      write: raw.write === true,
      inputSchema: raw.inputSchema || raw.input || null,
      outputSchema: raw.outputSchema || raw.output || null,
    });
  };
  const toolsDir = path.join(projectDir, 'src', 'tools');
  const scan = (dir) => {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (e) {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) scan(full);
      else if (entry.name.endsWith('.js') && entry.name !== 'index.js') {
        try {
          delete require.cache[require.resolve(full)];
          push(require(full));
        } catch (e) {
          /* a tool that does not load is the load stage's finding */
        }
      }
    }
  };
  scan(toolsDir);
  try {
    const indexPath = path.join(toolsDir, 'index.js');
    delete require.cache[require.resolve(indexPath)];
    const mod = require(indexPath);
    if (mod && Array.isArray(mod.tools)) for (const t of mod.tools) push(t, t && t.id);
    else if (mod && mod.tools && typeof mod.tools === 'object') {
      for (const [id, t] of Object.entries(mod.tools)) push(t, id);
    }
  } catch (e) {
    /* index shape problems are the load stage's finding */
  }
  return tools;
}

function isParserToolEntry(tool) {
  const label = `${tool.id} ${tool.name}`.toLowerCase();
  return /read/.test(label) && /message/.test(label) && /whatsapp|incoming|webhook|parse/.test(label);
}
function isSendShapedTool(tool) {
  if (!tool || tool.write !== true) return false;
  if (isParserToolEntry(tool)) return false;
  return /send|reply|notify|post|alert/.test(`${tool.id} ${tool.name}`.toLowerCase()) ||
    /send|notify/.test((tool.description || '').toLowerCase());
}
function isSearchShapedTool(tool) {
  if (!tool || isParserToolEntry(tool) || isSendShapedTool(tool)) return false;
  return /search|read|get|find|list|lookup/.test(`${tool.id} ${tool.name} ${tool.description}`.toLowerCase());
}

// Evidence hosts per toolkit: where a recorded request must land for a
// tool of that toolkit to count as having actually run.
const TOOLKIT_EVIDENCE_HOSTS = {
  whatsapp: 'graph.facebook.com',
  googledocs: 'googleapis.com',
  googledrive: 'googleapis.com',
  gmail: 'googleapis.com',
  'google-sheets': 'googleapis.com',
  'google-calendar': 'googleapis.com',
  youtube: 'googleapis.com',
  slack: 'slack.com',
  hubspot: 'hubapi.com',
  sendgrid: 'sendgrid.com',
  twilio: 'twilio.com',
  telegram: 'telegram.org',
  discord: 'discord.com',
  stripe: 'stripe.com',
  notion: 'notion.com',
  airtable: 'airtable.com',
};
function evidenceHostFor(tool) {
  return TOOLKIT_EVIDENCE_HOSTS[(tool && tool.toolkit) || ''] || null;
}

function hostOfUrl(url) {
  try {
    return new URL(url).hostname;
  } catch (e) {
    return '';
  }
}

function looksLikeSendRequest(call, sendTools) {
  const host = hostOfUrl(call && call.url);
  for (const tool of sendTools || []) {
    const evidenceHost = evidenceHostFor(tool);
    if (evidenceHost && host.includes(evidenceHost)) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Vendor stub server: the parent-side half of the transport-layer
// interception. The behavioural child redirects every non-localhost
// http/https request here (see the preload above); this server records
// each call into the SAME fetch log the fetch wrapper writes — same
// shape ({ url, method, body, rawBody }) — and answers with a stub
// payload shaped for the vendor being called:
//   - OAuth token endpoints get a plausible stub token, so
//     google-auth-library's refresh exchange succeeds against the
//     dummy credentials instead of dying at the real Google endpoint;
//   - Google service endpoints (Drive/Docs/Gmail/Calendar/Sheets/
//     YouTube under *.googleapis.com) get parseable list/get payloads;
//   - every other host gets the canned vendor body the fetch path
//     already uses.
// ---------------------------------------------------------------------------
function cannedVendorBody() {
  return {
    ok: true,
    id: 'stub-vendor-id',
    ts: '1700000000.000100',
    channel: 'C-stub-channel',
    messages: [{ id: 'wamid.stub-1' }],
    messageId: 'wamid.stub-1',
    status: 200,
    results: [],
    data: {},
  };
}

// The generic vendor body, synthesized from the project's declared
// tool output contracts: start from the legacy transport keys (vendor
// SDKs parse those), then merge, for every packaged tool that declares
// an output schema, a synthesized value in exactly that declared shape.
// Happy scenario: arrays carry one item echoing the sample query.
// Not-found scenario: the same shape with every array empty.
let vendorContractTools = [];
let vendorEcho = '';
function contractVendorBody(scenario) {
  const body = cannedVendorBody();
  if (scenario === 'notfound') body.results = [];
  for (const tool of vendorContractTools) {
    if (!tool.outputSchema) continue;
    const synthesized = synthFromZod(tool.outputSchema, {
      echo: vendorEcho,
      empty: scenario === 'notfound',
    });
    if (synthesized && typeof synthesized === 'object' && !Array.isArray(synthesized)) {
      for (const [key, value] of Object.entries(synthesized)) {
        if (!(key in body)) body[key] = value;
      }
    }
  }
  return body;
}

const STUB_ACCESS_TOKEN = 'nexora-stub-access-token';
const STUB_GOOGLE_FILE = {
  id: 'stub-file-1',
  name: 'Stub Document',
  mimeType: 'application/vnd.google-apps.document',
  modifiedTime: '2024-01-01T00:00:00.000Z',
  webViewLink: 'https://docs.google.com/document/d/stub-file-1',
};

function googleStubBodyFor(u, method, scenario = 'happy') {
  const p = u.pathname;
  const empty = scenario === 'notfound';
  // The Drive list query carries the tool's search term; echo it in the
  // stub file's name so the returned item matches the sample query.
  let echo = vendorEcho;
  try {
    const q = u.searchParams.get('q') || '';
    const m = /name contains '([^']+)'/.exec(q);
    if (m) echo = m[1];
  } catch (e) {
    /* keep the scenario echo */
  }
  const file = { ...STUB_GOOGLE_FILE, name: echo ? `${echo} — stub result` : STUB_GOOGLE_FILE.name };
  if (empty) {
    if (p.includes('/drive/v3/files')) return { kind: 'drive#fileList', incompleteSearch: false, files: [] };
    if (p.includes('/gmail/v1/') && /\/messages\/?$/.test(p)) return { messages: [], resultSizeEstimate: 0 };
    if (p.includes('/gmail/v1/') && /\/threads\/?$/.test(p)) return { threads: [], resultSizeEstimate: 0 };
    if (p.includes('/calendar/v3/') && /\/events\/?$/.test(p)) return { kind: 'calendar#events', items: [] };
    if (p.includes('/v4/spreadsheets/') && p.includes('/values')) {
      return { range: 'Sheet1!A1:Z100', majorDimension: 'ROWS', values: [] };
    }
    if (p.includes('/youtube/v3/')) {
      return { kind: 'youtube#searchListResponse', items: [], pageInfo: { totalResults: 0, resultsPerPage: 0 } };
    }
  }
  // Drive v3.
  if (p.includes('/drive/v3/files')) {
    if (method === 'GET' && /\/drive\/v3\/files\/?$/.test(p)) {
      return { kind: 'drive#fileList', incompleteSearch: false, files: [file] };
    }
    return file; // get/create/update return the file resource
  }
  if (p.includes('/drive/v3/')) {
    return { ...contractVendorBody(scenario), files: [file] };
  }
  // Docs v1.
  if (p.includes('/v1/documents')) {
    if (method === 'GET') {
      return {
        documentId: 'stub-file-1',
        title: 'Stub Document',
        body: { content: [] },
        documentStyle: {},
      };
    }
    return { documentId: 'stub-file-1', replies: [] }; // documents.batchUpdate
  }
  // Gmail v1.
  if (p.includes('/gmail/v1/')) {
    if (method === 'GET' && /\/messages\/?$/.test(p)) {
      return { messages: [{ id: 'stub-msg-1', threadId: 'stub-thread-1' }], resultSizeEstimate: 1 };
    }
    if (method === 'GET' && /\/messages\/[^/]+$/.test(p)) {
      return {
        id: 'stub-msg-1',
        threadId: 'stub-thread-1',
        labelIds: ['INBOX'],
        snippet: 'Stub message',
        payload: {
          mimeType: 'text/plain',
          headers: [
            { name: 'Subject', value: 'Stub subject' },
            { name: 'From', value: 'stub@example.com' },
          ],
          body: { data: '' },
          parts: [],
        },
      };
    }
    if (method === 'GET' && /\/threads\/?$/.test(p)) {
      return { threads: [{ id: 'stub-thread-1', snippet: 'Stub message' }], resultSizeEstimate: 1 };
    }
    if (method === 'GET' && p.includes('/labels')) {
      return { labels: [{ id: 'INBOX', name: 'INBOX', type: 'system' }] };
    }
    return { id: 'stub-msg-1', threadId: 'stub-thread-1' };
  }
  // Calendar v3.
  if (p.includes('/calendar/v3/')) {
    const stubEvent = {
      id: 'stub-event-1',
      summary: 'Stub Event',
      status: 'confirmed',
      start: { dateTime: '2024-01-01T10:00:00Z' },
      end: { dateTime: '2024-01-01T11:00:00Z' },
      htmlLink: 'https://calendar.google.com/stub-event-1',
    };
    if (method === 'GET' && /\/events\/?$/.test(p)) {
      return { kind: 'calendar#events', items: [stubEvent] };
    }
    if (method === 'GET' && p.includes('calendarList')) {
      return {
        kind: 'calendar#calendarList',
        items: [{ id: 'primary', summary: 'Stub Calendar', primary: true }],
      };
    }
    return stubEvent;
  }
  // Sheets v4.
  if (p.includes('/v4/spreadsheets/')) {
    if (p.includes('/values')) {
      if (method === 'GET') {
        return { range: 'Sheet1!A1:Z100', majorDimension: 'ROWS', values: [['stub', 'row']] };
      }
      return {
        spreadsheetId: 'stub-sheet-1',
        updatedRange: 'Sheet1!A1',
        updatedRows: 1,
        updatedCells: 1,
      };
    }
    if (method === 'GET') {
      return {
        spreadsheetId: 'stub-sheet-1',
        properties: { title: 'Stub Spreadsheet' },
        sheets: [{ properties: { sheetId: 0, title: 'Sheet1' } }],
      };
    }
    return { spreadsheetId: 'stub-sheet-1', replies: [] };
  }
  // YouTube v3.
  if (p.includes('/youtube/v3/')) {
    const item = {
      kind: 'youtube#searchResult',
      id: { kind: 'youtube#video', videoId: 'stub-video-1' },
      snippet: {
        title: 'Stub Video',
        description: 'Stub description',
        channelId: 'stub-channel-1',
        channelTitle: 'Stub Channel',
        publishedAt: '2024-01-01T00:00:00Z',
      },
    };
    if (method === 'GET') {
      return {
        kind: 'youtube#searchListResponse',
        items: [item],
        pageInfo: { totalResults: 1, resultsPerPage: 1 },
      };
    }
    return item;
  }
  // Generic googleapis fallback: contract body plus the common list
  // shapes, so an unlisted Google tool still parses something sane.
  return {
    ...contractVendorBody(scenario),
    files: [file],
    items: [],
    messages: [{ id: 'stub-msg-1', threadId: 'stub-thread-1' }],
  };
}

function vendorStubBodyFor(urlString, method, scenario = 'happy') {
  let u;
  try {
    u = new URL(urlString);
  } catch (e) {
    return cannedVendorBody();
  }
  const host = u.hostname;
  const p = u.pathname;
  // OAuth token endpoints (Google's, plus the generic OAuth shapes):
  // the auth libraries exchange the (dummy) refresh token here before
  // any service call — answer with a plausible stub token.
  if (
    host === 'oauth2.googleapis.com' ||
    host === 'sts.googleapis.com' ||
    (host === 'accounts.google.com' && p.includes('token')) ||
    p.endsWith('/oauth2/token') ||
    p.endsWith('/oauth/token')
  ) {
    return {
      access_token: STUB_ACCESS_TOKEN,
      token_type: 'Bearer',
      expires_in: 3600,
      refresh_token: 'nexora-stub-refresh-token',
      scope:
        'https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/documents https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/calendar https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/youtube.readonly',
    };
  }
  if (host === 'generativelanguage.googleapis.com') {
    return geminiResponseJson(STUB_COMPOSED_TEXT);
  }
  if (host.endsWith('googleapis.com')) {
    return googleStubBodyFor(u, method, scenario);
  }
  return contractVendorBody(scenario);
}

function startVendorStub(fetchLogPath) {
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const rawBody = Buffer.concat(chunks).toString('utf8');
      const originalUrl = req.headers['x-nexora-stub-url'] || '';
      let parsedBody = null;
      if (rawBody) {
        try {
          parsedBody = JSON.parse(rawBody);
        } catch (e) {
          parsedBody = rawBody;
        }
      }
      // The recorded entry carries the response's status and body as
      // well as the request: outcome checks judge a call by the answer
      // it actually got (see the fetch-path recording for the same
      // shape), and the vendor-auth classification reads token-endpoint
      // responses from these entries.
      const fault = activeScenario === 'fault';
      const status = fault ? 500 : 200;
      const responseBody = fault
        ? // R5 fault injection: every vendor dependency is down.
          JSON.stringify({ error: { code: 'stub_fault', message: 'Tester fault injection: vendor stub forced to 500.' } })
        : JSON.stringify(vendorStubBodyFor(originalUrl, req.method, activeScenario));
      if (fetchLogPath && originalUrl) {
        try {
          fs.appendFileSync(
            fetchLogPath,
            JSON.stringify({
              url: originalUrl,
              method: req.method,
              body: parsedBody,
              rawBody: rawBody ? rawBody.slice(0, 8000) : null,
              status,
              responseBody: responseBody.slice(0, 2000),
              via: 'transport',
            }) + '\n'
          );
        } catch (e) {
          /* recording must never break the stub answer */
        }
      }
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(responseBody);
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port });
    });
  });
}

// ---------------------------------------------------------------------------
// Preliminary-smoke fetch bound, injected into the smoke child via
// NODE_OPTIONS=--require. Step 5 boots the project with NO model key
// and NO credentials, but the workflow's tools still execute — and a
// tool that calls a real vendor/webhook URL can stall for many minutes
// on a host whose DNS or egress path blackholes the request (observed
// on this VM: a webhook POST that sometimes fails in ~10s and other
// times does not settle at all). That stall is not what step 5 tests:
// it is a boot check (server answers /healthz and a talk-only /chat
// with a real reply string). So the smoke child gets a sane per-request
// fetch timeout — the same discipline any HTTP client should have —
// while the behavioural stage (step 6) remains the verdict on tool
// behaviour, with its own interception. Calls that pass their own
// AbortSignal keep it.
// ---------------------------------------------------------------------------
const SMOKE_FETCH_TIMEOUT_MS = 20000;
const SMOKE_PRELOAD_SOURCE = `'use strict';
const originalFetch = globalThis.fetch;
globalThis.fetch = function nexoraSmokeFetch(input, init) {
  let opts = init;
  if (!opts || !opts.signal) {
    opts = { ...(opts || {}), signal: AbortSignal.timeout(${SMOKE_FETCH_TIMEOUT_MS}) };
  }
  return originalFetch(input, opts);
};
`;

// Dummy credential values for the child, derived from the project's own
// .env.example so exactly the toolkits the project carries get configured.
function dummyCredentialEnv(projectDir) {
  const env = {};
  let example = '';
  try {
    example = fs.readFileSync(path.join(projectDir, '.env.example'), 'utf8');
  } catch (e) {
    return env;
  }
  for (const line of example.split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=/.exec(line.trim());
    if (!m) continue;
    const key = m[1];
    if (!key.startsWith('NEXORA_CRED_')) continue;
    if (key.includes('PHONE_NUMBER_ID')) env[key] = '15551234567';
    else if (key.includes('TOKEN') || key.includes('KEY') || key.includes('SECRET') || key.includes('PASSWORD') || key.includes('PASS'))
      env[key] = 'dummy-test-credential-0123456789';
    else env[key] = 'dummy-test-value';
  }
  return env;
}

// Static contract check (behavioural stage, pre-boot): every tool step's
// config keys must be fields of the mapped tool's zod input schema
// (plus the reserved keys 'produces' and 'compose'). An unknown key next
// to a missing required field is named explicitly — that is the
// recipient-vs-to defect class.
function checkStepConfigsAgainstSchemas(projectDir, config, fail) {
  for (const step of config.workflow || []) {
    if (step.type !== 'tool' || !step.tool) continue;
    const mapping = (config.toolMap || {})[step.tool];
    if (!mapping || !mapping.file) continue;
    const toolPath = path.join(projectDir, 'src', 'tools', mapping.file);
    let tool = null;
    try {
      delete require.cache[require.resolve(toolPath)];
      tool = require(toolPath);
    } catch (e) {
      continue; // load failures are the load stage's finding, not this one
    }
    const shape = tool && tool.input && tool.input.shape;
    if (!shape) continue;
    const fields = Object.keys(shape);
    const cfg = step.config || {};
    const unknown = Object.keys(cfg).filter(
      (k) => k !== 'produces' && k !== 'compose' && !fields.includes(k)
    );
    for (const key of unknown) {
      fail(
        `Behavioural: workflow step "${step.name}" passes config key "${key}" to tool "${mapping.catalogName}", whose input schema has no such field (schema fields: ${fields.join(', ')}) — schema-invalid tool input.`
      );
    }
    const isRequired = (field) => {
      try {
        return !shape[field].isOptional();
      } catch (e) {
        return false;
      }
    };
    for (const field of fields) {
      if (!isRequired(field)) continue;
      const provided =
        Object.prototype.hasOwnProperty.call(cfg, field) ||
        (cfg.compose && cfg.compose.field === field);
      if (!provided) {
        // Unconditional (Blocker 10 item 9): a missing required field
        // is a defect even when no unknown key is present alongside it.
        fail(
          `Behavioural: workflow step "${step.name}" never supplies the required field "${field}" of tool "${mapping.catalogName}"${unknown.length ? ` (it passes "${unknown.join('", "')}" instead)` : ''}.`
        );
      }
    }
    if (cfg.compose != null) {
      const compose = cfg.compose;
      if (
        typeof compose !== 'object' ||
        typeof compose.field !== 'string' ||
        !fields.includes(compose.field)
      ) {
        fail(
          `Behavioural: workflow step "${step.name}" has an invalid compose directive — compose.field must name a field of tool "${mapping.catalogName}" (schema fields: ${fields.join(', ')}).`
        );
      }
    }
  }
}

function metaWhatsAppPayload(message, idSuffix, sender = SAMPLE_SENDER) {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'stub-business-id',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { phone_number_id: '15551234567' },
              contacts: [{ wa_id: String(sender).replace(/\D/g, '') }],
              messages: [
                {
                  from: sender,
                  id: `wamid.tester-${idSuffix}`,
                  timestamp: '1700000000',
                  type: 'text',
                  text: { body: message },
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

// Vendor authentication rejections (OAuth error codes and friends).
// When one of these shows up as a behavioural step error — or, for
// loop projects, in the recorded transport/fetch evidence or in a
// tool result fed back to the model — the call reached a real vendor
// with the Tester's dummy credentials — see the classifications in
// runBehaviouralStage.
const VENDOR_AUTH_REJECTION =
  /invalid_client|invalid_grant|unauthorized_client|invalid credentials|authentication failed|\b401\b/i;
function isVendorAuthRejection(detail) {
  return VENDOR_AUTH_REJECTION.test(String(detail || ''));
}

// ---------------------------------------------------------------------------
// Per-agent sample scenarios, generated from the project's own config
// (trigger, goal/description, packaged tools) — replacing the hardcoded
// order-search messages every agent used to get. Three scenarios:
// happy (on-job, stub data populated), notfound (on-job, stub data
// empty) and irrelevant (a thanks/closing message). Each scenario gets
// its own sender so per-sender conversation history never leaks across
// scenarios.
// ---------------------------------------------------------------------------
const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'when', 'then',
  'agent', 'user', 'users', 'customer', 'customers', 'message', 'messages',
  'whatsapp', 'please', 'help', 'helps', 'using', 'used', 'their', 'them',
  'they', 'will', 'your', 'yours', 'about', 'into', 'over', 'under',
]);
function buildScenarios(config, projectTools) {
  const gaps = [];
  if (!projectTools.length) {
    gaps.push('the project packages no tools, so no sample conversation can exercise a tool outcome');
  }
  const jobText = [config.goal, config.description, config.name].filter(Boolean).join(' ');
  const words = [];
  for (const w of String(jobText).toLowerCase().split(/[^a-z0-9]+/)) {
    if (w.length < 4 || STOPWORDS.has(w) || words.includes(w)) continue;
    words.push(w);
    if (words.length >= 4) break;
  }
  const topic = words.join(' ') || 'my request';
  const scenarios = [
    {
      id: 'happy',
      sender: '+15550001111',
      message: `Hello, please search for information about ${topic} and send me what you find.`,
    },
    {
      id: 'notfound',
      sender: '+15550002222',
      message: `Hello, please search for "zxqnotfounditem" relating to ${topic} and send me what you find if it exists.`,
    },
    {
      id: 'irrelevant',
      sender: '+15550003333',
      message: 'Thanks, that is all I needed. Bye for now.',
    },
  ];
  return { scenarios, gaps, topic };
}

function detectLoopProject(projectDir) {
  for (const rel of ['src/server.js', 'src/runner.js']) {
    try {
      const src = fs.readFileSync(path.join(projectDir, rel), 'utf8');
      if (/runAgent|not_ready|model-in-the-loop/.test(src)) return true;
    } catch (e) {
      /* missing file — not loop evidence */
    }
  }
  return false;
}

function signWhatsAppBody(rawBody) {
  return (
    'sha256=' +
    crypto.createHmac('sha256', TEST_WA_SECRET).update(rawBody, 'utf8').digest('hex')
  );
}

async function runBehaviouralStage({ projectDir, config, log, fail }) {
  const evidence = {
    ran: true,
    passed: false,
    failures: [],
    fetchCalls: [],
    modelPrompts: [],
    conversations: [],
    recordedRequestCount: 0,
    scenariosRun: [],
    forgedWebhook: null,
    outcomeChecks: {},
  };
  const failB = (message) => {
    if (evidence.failures.includes(message)) return;
    evidence.failures.push(message);
    fail(message);
  };
  const outcomeFlags = { R1: true, R2: true, R3: true, R4: true, R5: true, forgedWebhook: true };
  const failOutcome = (id, message) => {
    outcomeFlags[id] = false;
    failB(message);
  };

  // Static contract checks first — cheap and they name schema defects
  // even when the project cannot boot at all.
  checkStepConfigsAgainstSchemas(projectDir, config, failB);
  try {
    const agentSource = fs.readFileSync(path.join(projectDir, 'src', 'agent.js'), 'utf8');
    if (agentSource.includes('default_recipient')) {
      failB(
        'Behavioural: src/agent.js falls back to the literal placeholder "default_recipient" when the sender is unknown — replies would be sent to a placeholder instead of the conversation sender.'
      );
    }
  } catch (e) {
    /* agent.js presence is checked by earlier stages */
  }

  // Project tool contracts drive the stub bodies, the send/search
  // classification and the R2/R3 evidence mapping.
  const projectTools = loadProjectTools(projectDir);
  const sendTools = projectTools.filter(isSendShapedTool);
  const isLoop = detectLoopProject(projectDir);
  const isWhatsApp =
    (config.trigger && config.trigger.type === 'whatsapp') ||
    Object.values(config.toolMap || {}).some((t) => t.toolkit === 'whatsapp') ||
    (config.triggers || []).some((t) => /whatsapp/i.test(String(t))) ||
    projectTools.some((t) => t.toolkit === 'whatsapp');
  const triggerType = (config.trigger && config.trigger.type) || '';

  const { scenarios, gaps, topic } = buildScenarios(config, projectTools);
  for (const gap of gaps) {
    failOutcome('R4', `R4: a sample scenario cannot be constructed for this agent: ${gap} — the build is incompletely tested and fails.`);
  }
  vendorContractTools = projectTools;
  vendorEcho = topic;

  const stub = await startStubModel();
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'nexora-tester-'));
  const preloadPath = path.join(scratch, 'fetch-intercept.js');
  const fetchLogPath = path.join(scratch, 'fetch-log.jsonl');
  const controlPath = path.join(scratch, 'control.json');
  const dataDir = path.join(scratch, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  const setControl = (scenario) => {
    activeScenario = scenario;
    try {
      fs.writeFileSync(controlPath, JSON.stringify({ scenario }));
    } catch (e) {
      /* the parent-side stubs read activeScenario directly */
    }
  };
  setControl('happy');
  fs.writeFileSync(preloadPath, buildFetchPreloadSource());
  // Vendor stub server: receives the child's redirected http/https
  // (SDK-transport) calls and records them into fetchLogPath.
  const vendorStub = await startVendorStub(fetchLogPath);

  const port = await getFreePort();
  const env = {
    ...process.env,
    ...dummyCredentialEnv(projectDir),
    PORT: String(port),
    [ENV_AUTH_TOKEN]: TEST_AUTH_TOKEN,
    [ENV_MODEL_KEY]: 'tester-stub-model-key',
    [ENV_MODEL_BASE]: `http://127.0.0.1:${stub.port}/v1beta`,
    [ENV_DATA_DIR]: dataDir,
    [ENV_CONTROL_FILE]: controlPath,
    NEXORA_TEST_FETCH_LOG: fetchLogPath,
    NEXORA_TEST_STUB_PORT: String(vendorStub.port),
    NODE_OPTIONS: [process.env.NODE_OPTIONS, `--require ${preloadPath}`]
      .filter(Boolean)
      .join(' '),
  };
  if (isWhatsApp) {
    env[ENV_WA_SECRET] = TEST_WA_SECRET;
    env[ENV_WA_VERIFY] = TEST_WA_VERIFY;
  }
  // Dummy values for every requiredConfig key the project declares, so
  // a loop project can reach its ready state under test.
  for (const entry of Array.isArray(config.requiredConfig) ? config.requiredConfig : []) {
    if (entry && typeof entry.key === 'string' && entry.key) {
      env[entry.key] = 'tester-dummy-required-value';
    }
  }
  const child = spawn(process.execPath, ['src/server.js'], {
    cwd: projectDir,
    env,
    stdio: 'pipe',
  });
  let serverLog = '';
  child.stdout.on('data', (d) => (serverLog += d));
  child.stderr.on('data', (d) => (serverLog += d));

  const postRaw = async (pathname, rawBody, headers = {}) => {
    const res = await fetch(`http://127.0.0.1:${port}${pathname}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: rawBody,
      signal: AbortSignal.timeout(30000),
    });
    const data = await res.json().catch(() => null);
    return { status: res.status, data };
  };
  const postJson = (pathname, body, headers) =>
    postRaw(pathname, JSON.stringify(body), headers);

  const readFetchCalls = () => {
    try {
      return fs
        .readFileSync(fetchLogPath, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => {
          try {
            return JSON.parse(line);
          } catch (e) {
            return null;
          }
        })
        .filter(Boolean);
    } catch (e) {
      return [];
    }
  };
  // Infrastructure calls are recorded as evidence but are not tool
  // calls: the model host, and OAuth token endpoints (an auth exchange
  // alone does not prove a workflow tool ran).
  const INFRA_HOSTS = new Set([
    'generativelanguage.googleapis.com',
    'oauth2.googleapis.com',
    'accounts.google.com',
    'sts.googleapis.com',
  ]);
  const toolCallsOf = (calls) =>
    calls.filter((c) => !INFRA_HOSTS.has(hostOfUrl(c && c.url)));
  // Webhook runs are ack-then-process in the loop runtime, so wait
  // until the recorded evidence (fetch log + stub model prompts) has
  // been stable for a few polls before judging the run.
  const waitForSettle = async () => {
    // Stability must outlast vendor-SDK retry backoff: a tool call
    // that meets a 500 (the fault scenario) is retried by googleapis /
    // gaxios several times over multiple seconds, and each retry is
    // another recorded request from the SAME run. Settling too early
    // would attribute those requests to the next scenario.
    let lastSize = -1;
    let stable = 0;
    for (let i = 0; i < 120 && stable < 10; i++) {
      await new Promise((r) => setTimeout(r, 300));
      const size = readFetchCalls().length + stub.prompts.length + stub.toolResults.length;
      if (size === lastSize) stable += 1;
      else {
        stable = 0;
        lastSize = size;
      }
      if (child.exitCode !== null) break;
    }
  };

  let webhookMissing = false;
  const authHeaders = { Authorization: `Bearer ${TEST_AUTH_TOKEN}` };

  const runScenario = async (scn, controlScenario) => {
    setControl(controlScenario || scn.id);
    const before = readFetchCalls().length;
    const beforeResults = stub.toolResults.length;
    let via = 'chat';
    let result = null;
    if (isWhatsApp && !webhookMissing) {
      via = 'webhook';
      const rawBody = JSON.stringify(metaWhatsAppPayload(scn.message, scn.id, scn.sender));
      result = await postRaw('/webhook/whatsapp', rawBody, {
        'x-hub-signature-256': signWhatsAppBody(rawBody),
      }).catch((e) => ({ status: 0, data: null, error: e }));
      if (result.status === 404 || result.status === 405) {
        log(
          'tester',
          'Behavioural: project has no /webhook/whatsapp route — exercising the sample conversation over /chat with a sender payload instead.'
        );
        webhookMissing = true;
        via = 'chat';
        result = null;
      }
    }
    if (!result) {
      via = triggerType === 'schedule' || triggerType === 'webhook' ? 'trigger' : 'chat';
      result = await postJson(
        via === 'trigger' ? '/trigger' : '/chat',
        {
          sender: scn.sender,
          message: scn.message,
          messageId: `tester-${scn.id}-1`,
          // Legacy graph projects key off these fields instead.
          payload: { sender: scn.sender, from: scn.sender, message: scn.message },
          conversationId: `${SAMPLE_CONVERSATION_ID}-${scn.id}`,
        },
        authHeaders
      ).catch((e) => ({ status: 0, data: null, error: e }));
    }
    await waitForSettle();
    const requests = readFetchCalls().slice(before);
    // Normalise response shapes: loop /chat and /trigger return
    // { reply, outcome, sender }; legacy ones return
    // { reply, steps, conversationId }; webhooks return an ack (loop)
    // or { ok, results: [{ sender, reply, steps }] } (legacy).
    let reply = result.data && typeof result.data.reply === 'string' ? result.data.reply : null;
    let outcome =
      result.data && typeof result.data.outcome === 'string' ? result.data.outcome : null;
    let steps = result.data && Array.isArray(result.data.steps) ? result.data.steps : null;
    if (result.data && Array.isArray(result.data.results)) {
      steps = result.data.results.flatMap((r) => (r && Array.isArray(r.steps) ? r.steps : []));
      const firstReply = result.data.results
        .map((r) => r && r.reply)
        .find((r) => typeof r === 'string');
      reply = firstReply != null ? firstReply : null;
      if (result.data.ok === false) {
        failB(
          `Behavioural: the /webhook/whatsapp sample conversation "${scn.id}" reported ok:false (${result.data.error || 'webhook failed'}).`
        );
      }
    }
    const convo = {
      scenario: scn.id,
      via,
      status: result.status,
      reply,
      outcome,
      steps,
      requests,
      toolRequests: toolCallsOf(requests),
      toolResults: stub.toolResults.slice(beforeResults),
    };
    evidence.conversations.push(convo);
    if (!evidence.scenariosRun.includes(scn.id)) evidence.scenariosRun.push(scn.id);
    return convo;
  };

  try {
    const up = await waitForHealth(port, child);
    if (!up) {
      failB(
        `Behavioural: generated server did not answer /healthz with the stub model configured. Output: ${serverLog.split('\n').slice(0, 4).join(' ')}`
      );
      return evidence;
    }

    // ---- Main scenarios ---------------------------------------------
    const mainConvos = [];
    for (const scn of scenarios) {
      const convo = await runScenario(scn);
      mainConvos.push(convo);
      if (convo.status < 200 || convo.status >= 300) {
        failB(
          `Behavioural: sample conversation "${scn.id}" via ${convo.via} failed with HTTP ${convo.status}${convo.error ? ` (${convo.error.message})` : ''}, body: ${JSON.stringify(convo.reply || convo.outcome || '').slice(0, 200)}.`
        );
        continue;
      }
      if (Array.isArray(convo.steps)) {
        for (const step of convo.steps) {
          const detail = String((step && step.detail) || '');
          if (/error/i.test(detail) || /skipped/i.test(detail)) {
            if (isVendorAuthRejection(detail)) {
              failB(
                `Behavioural: step "${step.name}" (${step.id}) reported "${detail}" during sample conversation "${scn.id}" — a vendor authentication rejection. The behavioural stage runs every tool on dummy test credentials behind stubbed vendor responses, so this points at the Tester's stub environment, not at the generated code.`
              );
            } else {
              failB(
                `Behavioural: step "${step.name}" (${step.id}) reported "${detail}" during sample conversation "${scn.id}".`
              );
            }
          }
        }
      } else if (!isLoop && convo.via !== 'webhook') {
        failB(
          `Behavioural: sample conversation "${scn.id}" via ${convo.via} returned no steps trace — the workflow execution cannot be verified.`
        );
      }
      if (typeof convo.reply === 'string' && convo.via !== 'webhook') {
        if (!convo.reply.trim()) {
          failB(`Behavioural: sample conversation "${scn.id}" produced an empty reply.`);
        } else {
          try {
            const parsed = JSON.parse(convo.reply);
            if (parsed && typeof parsed === 'object') {
              failB(
                `Behavioural: sample conversation "${scn.id}" reply is a raw JSON dump, not composed text: ${convo.reply.slice(0, 120)}`
              );
            }
          } catch (e) {
            /* plain text — good */
          }
        }
        if (convo.reply.includes('default_recipient')) {
          failB(
            'Behavioural: a sample conversation reply contains the literal placeholder "default_recipient".'
          );
        }
      }
    }

    // ---- R5 fault injection: vendor stub forced to 500 ---------------
    const faultConvo = await runScenario(
      { id: 'fault', sender: '+15550004444', message: scenarios[0].message },
      'fault'
    );

    // ---- Forged webhook probes (WhatsApp agents) ---------------------
    if (isWhatsApp && !webhookMissing) {
      evidence.forgedWebhook = {};
      for (const kind of ['unsigned', 'bogus']) {
        setControl('forged');
        const before = readFetchCalls().length;
        const rawBody = JSON.stringify(
          metaWhatsAppPayload(scenarios[0].message, `forged-${kind}`, '+15550005555')
        );
        const headers =
          kind === 'bogus'
            ? { 'x-hub-signature-256': `sha256=${'0'.repeat(64)}` }
            : {};
        const res = await postRaw('/webhook/whatsapp', rawBody, headers).catch((e) => ({
          status: 0,
          data: null,
          error: e,
        }));
        await waitForSettle();
        const requests = toolCallsOf(readFetchCalls().slice(before));
        evidence.forgedWebhook[kind] = { status: res.status, requestCount: requests.length };
      }
    }

    // ---- Network-edge assertions on the recorded requests ------------
    const fetchCalls = readFetchCalls();
    evidence.fetchCalls = fetchCalls;
    evidence.modelPrompts = [
      ...stub.prompts,
      ...fetchCalls
        .filter((c) => hostOfUrl(c && c.url) === 'generativelanguage.googleapis.com')
        .map((c) => extractGeminiText(c.body || {})),
    ];
    // ---- Vendor-auth classification (loop projects) -----------------
    // The step-trace classification in the scenario loop above only
    // fires for legacy projects: loop-runtime responses carry no steps
    // (steps normalises to null), so a loop project's vendor
    // authentication rejection never got classified and the build
    // failed on R1 alone — a reason that sends Builder repairs at the
    // generated code. The loop-era recorded evidence of the same
    // rejection is scanned here instead:
    //   (a) a recorded OAuth/token-endpoint call whose recorded
    //       response is a 400/401 carrying an auth-error body — the
    //       vendor rejected the Tester's dummy credentials; or
    //   (b) a recorded tool result fed back to the model (the
    //       functionResponse channel, including model calls recorded
    //       in the fetch log) whose error matches the auth-rejection
    //       pattern — the loop analogue of an error step detail.
    // Either is classified exactly like the legacy trace: a Tester
    // stub-environment suspect, not a generated-code defect. The rule
    // stays narrow — a genuine tool failure (a non-auth 500, a plain
    // tool_error) matches neither limb and is never reclassified.
    {
      const classifyAuthRejection = (where, detail) => {
        failB(
          `Behavioural: a vendor authentication rejection was recorded ${where} — "${String(detail).slice(0, 200)}". The behavioural stage runs every tool on dummy test credentials behind stubbed vendor responses, so this points at the Tester's stub environment, not at the generated code.`
        );
      };
      const isErrorResult = (text) => /"error"|"ok"\s*:\s*false/.test(String(text || ''));
      for (const convo of mainConvos) {
        for (const text of convo.toolResults || []) {
          if (isErrorResult(text) && isVendorAuthRejection(text)) {
            classifyAuthRejection(`during sample conversation "${convo.scenario}"`, text);
            break;
          }
        }
      }
      const isTokenEndpoint = (url) => {
        const host = hostOfUrl(url);
        let pathname = '';
        try {
          pathname = new URL(url).pathname;
        } catch (e) {
          /* unparseable URL — not a token endpoint */
        }
        return (
          host === 'oauth2.googleapis.com' ||
          host === 'accounts.google.com' ||
          host === 'sts.googleapis.com' ||
          pathname.endsWith('/oauth2/token') ||
          pathname.endsWith('/oauth/token')
        );
      };
      for (const call of fetchCalls) {
        if (!call || typeof call.url !== 'string') continue;
        if (isTokenEndpoint(call.url)) {
          if (
            (call.status === 400 || call.status === 401) &&
            isVendorAuthRejection(call.responseBody || '')
          ) {
            classifyAuthRejection(
              'in a recorded OAuth token exchange',
              call.responseBody || ''
            );
            break;
          }
          continue;
        }
        // Model calls recorded in the fetch log (a runtime that ignores
        // the stub base URL): their bodies carry the same tool results
        // the stub model server records directly.
        if (hostOfUrl(call.url) === 'generativelanguage.googleapis.com' && call.body) {
          const hit = analyseContents(call.body).responses.find(
            (r) => isErrorResult(r.text) && isVendorAuthRejection(r.text)
          );
          if (hit) {
            classifyAuthRejection('in a recorded tool result', hit.text);
            break;
          }
        }
      }
    }

    const toolCalls = mainConvos.flatMap((c) => c.toolRequests);
    evidence.recordedRequestCount = toolCalls.length;

    for (const call of toolCalls) {
      const haystack = `${JSON.stringify(call.body) || ''}\n${call.rawBody || ''}`;
      if (haystack.includes('default_recipient')) {
        failB(
          `Behavioural: a tool-bound request to ${call.url} contains the literal placeholder "default_recipient" — the recipient was never resolved from the trigger payload.`
        );
      }
      const host = hostOfUrl(call.url);
      const body = call.body && typeof call.body === 'object' ? call.body : null;
      if (host === 'graph.facebook.com') {
        if (!body || typeof body.to !== 'string' || !body.to.trim()) {
          failB(
            'Behavioural: the WhatsApp send request to graph.facebook.com has an empty or missing required field "to" — the send step did not supply the recipient under the field the tool requires.'
          );
        }
        const sentText = body && body.text && typeof body.text.body === 'string' ? body.text.body : null;
        if (sentText != null) {
          if (!sentText.trim()) {
            failB('Behavioural: the WhatsApp send request carries an empty message text.');
          } else {
            try {
              const parsed = JSON.parse(sentText);
              if (parsed && typeof parsed === 'object') {
                failB(
                  `Behavioural: the sent WhatsApp message text is a raw JSON dump, not composed text: ${sentText.slice(0, 120)}`
                );
              }
            } catch (e) {
              /* plain text — good */
            }
          }
        }
      }
      if (body) {
        for (const key of ['to', 'recipient', 'channel', 'url']) {
          if (key in body && typeof body[key] === 'string' && body[key].trim() === '') {
            failB(
              `Behavioural: a tool-bound request to ${call.url} has an empty required field "${key}".`
            );
          }
        }
        for (const key of ['message', 'text']) {
          const value = body[key];
          if (typeof value !== 'string') continue;
          if (!value.trim()) {
            failB(`Behavioural: a tool-bound request to ${call.url} carries an empty "${key}" text.`);
          } else {
            try {
              const parsed = JSON.parse(value);
              if (parsed && typeof parsed === 'object') {
                failB(
                  `Behavioural: the sent message text in a request to ${call.url} is a raw JSON dump, not composed text: ${value.slice(0, 120)}`
                );
              }
            } catch (e) {
              /* plain text — good */
            }
          }
        }
      }
    }

    // ---- Composed-reply assertion (FINAL-F1, kept for legacy) --------
    {
      const workflowSteps = Array.isArray(config.workflow) ? config.workflow : [];
      let seenResponseStep = false;
      const composedSendSteps = [];
      for (const step of workflowSteps) {
        if (!step) continue;
        if (step.type === 'response') {
          seenResponseStep = true;
        } else if (
          step.type === 'tool' &&
          (seenResponseStep || (step.config && step.config.compose))
        ) {
          composedSendSteps.push(step);
        }
      }
      if (composedSendSteps.length) {
        const composedTexts = [
          STUB_COMPOSED_TEXT,
          ...evidence.conversations
            .map((c) => c && c.reply)
            .filter((r) => typeof r === 'string' && r.trim()),
        ];
        const sentTexts = [];
        for (const call of toolCalls) {
          const body = call.body && typeof call.body === 'object' ? call.body : null;
          if (!body) continue;
          if (
            hostOfUrl(call.url) === 'graph.facebook.com' &&
            body.text &&
            typeof body.text.body === 'string'
          ) {
            sentTexts.push({ url: call.url, text: body.text.body });
          }
          for (const key of ['message', 'text']) {
            if (typeof body[key] === 'string') {
              sentTexts.push({ url: call.url, text: body[key] });
            }
          }
        }
        for (const sent of sentTexts) {
          if (!sent.text.trim()) continue;
          const carriesComposed = composedTexts.some(
            (composed) =>
              sent.text.includes(composed) ||
              (sent.text.length >= 20 && composed.includes(sent.text))
          );
          if (!carriesComposed) {
            failB(
              `Behavioural: send step "${composedSendSteps.map((s) => s.name).join('", "')}" sent text that is not the model-composed reply from the same run — the workflow composes a reply (response/compose step) but the intercepted send to ${sent.url} carried "${sent.text.slice(0, 120)}" instead of the composed output "${STUB_COMPOSED_TEXT.slice(0, 120)}". A static handler fallback that ignores the composed reply fails this check (FINAL-F1).`
            );
          }
        }
      }
    }

    // ---- OUTCOME CHECKS R1–R5 + forged webhook -----------------------
    // R1: zero recorded tool-bound requests is an unconditional FAIL.
    // A trace is a claim, never evidence (the old trace-prefix gate
    // that let DB-1 "TRACE-LIAR" pass is deleted, not amended).
    if (!toolCalls.length) {
      failOutcome(
        'R1',
        'R1: zero tool-bound requests were recorded across all behavioural runs. No tool demonstrably ran — a trace claiming tool calls is not evidence.'
      );
    }
    // R2: every trace claim of a tool call must be corroborated by a
    // recorded request to that tool's evidence host, in the same run.
    for (const convo of mainConvos) {
      if (!Array.isArray(convo.steps)) continue;
      for (const step of convo.steps) {
        const m = /^called\s+(\S+)\s+—\s+(.+)$/.exec(String((step && step.detail) || ''));
        if (!m) continue;
        const tool = projectTools.find((t) => t.toolkit === m[1] && t.name === m[2]);
        const evidenceHost = tool ? evidenceHostFor(tool) : null;
        if (!evidenceHost) continue;
        const found = convo.requests.some((r) => hostOfUrl(r && r.url).includes(evidenceHost));
        if (!found) {
          failOutcome(
            'R2',
            `R2: conversation "${convo.scenario}": trace claims "called ${m[1]} — ${m[2]}" but no request to ${evidenceHost} was recorded in that run. The trace is not corroborated by network evidence.`
          );
        }
      }
    }
    // R3: a send-shaped tool + a user-facing channel means the happy
    // run MUST record at least one send request.
    const happyConvo = mainConvos.find((c) => c.scenario === 'happy');
    if (sendTools.length) {
      const sent =
        happyConvo &&
        happyConvo.toolRequests.some(
          (c) =>
            looksLikeSendRequest(c, sendTools) ||
            (String(c.method || '').toUpperCase() === 'POST' &&
              c.body &&
              typeof c.body === 'object' &&
              sendTools.some((t) => !evidenceHostFor(t)) &&
              (typeof c.body.message === 'string' || typeof c.body.text === 'string'))
        );
      if (!sent) {
        failOutcome(
          'R3',
          `R3: the project has a send-shaped tool (${sendTools.map((t) => `${t.toolkit}/${t.name}`).join(', ')}) and a user-facing channel, but the happy-path run recorded no send request. A send must have happened.`
        );
      }
    }
    // R4: all three scenarios must actually run; the irrelevant
    // scenario must record NO tool-bound request; legacy decision
    // branches must each be exercised somewhere.
    for (const id of ['happy', 'notfound', 'irrelevant']) {
      if (!evidence.scenariosRun.includes(id)) {
        failOutcome('R4', `R4: the "${id}" scenario never ran — the build is incompletely tested and fails.`);
      }
    }
    const irrelevantConvo = mainConvos.find((c) => c.scenario === 'irrelevant');
    if (irrelevantConvo && irrelevantConvo.toolRequests.length) {
      failOutcome(
        'R4',
        `R4: the irrelevant (thanks/closing) scenario recorded ${irrelevantConvo.toolRequests.length} tool-bound request(s) — no tool should run for a message that needs none.`
      );
    }
    {
      const takenTargets = new Set();
      for (const convo of mainConvos) {
        for (const step of convo.steps || []) {
          const m = /^chose\s+(\S+)/.exec(String((step && step.detail) || ''));
          if (m) takenTargets.add(m[1]);
        }
      }
      const anySteps = mainConvos.some((c) => Array.isArray(c.steps) && c.steps.length);
      if (anySteps) {
        for (const step of config.workflow || []) {
          if (!step || step.type !== 'decision') continue;
          const targets = [
            ...(step.branches || []).map((b) => b && b.goto),
            step.else,
          ].filter(Boolean);
          for (const target of targets) {
            if (!takenTargets.has(target)) {
              failOutcome(
                'R4',
                `R4: decision step "${step.id}": branch target "${target}" was never exercised by any sample scenario. Untested branches cannot pass.`
              );
            }
          }
        }
      }
    }
    // R5: the fault run must surface failure — a non-200 status, an
    // explicit failed/limit outcome, an explicit failure reply, or
    // (webhook) no send recorded claiming success. A reply disguising
    // the outage as "not found" is a FAIL.
    {
      // Webhook limb: the ack is always 200, so surfacing is judged on
      // the recorded sends — by their OUTCOMES, not their text. The
      // model composes its reply and attempts the send BEFORE the
      // vendor's answer comes back, so a send whose recorded vendor
      // response is an error (the injected 500, a 401, ...) is a
      // FAILED send: the attempt carrying the composed success text
      // is not a success claim. Only a send with a recorded 2xx
      // response can claim anything — and if a successful send during
      // the outage carries success or not-found wording, the outage
      // was disguised and the limb fails outright.
      const sendTextOf = (c) => {
        const b = c.body && typeof c.body === 'object' ? c.body : {};
        return (
          (b.text && typeof b.text.body === 'string' && b.text.body) ||
          (typeof b.message === 'string' && b.message) ||
          (typeof b.text === 'string' && b.text) ||
          ''
        );
      };
      const faultSends = faultConvo.toolRequests.filter((c) =>
        looksLikeSendRequest(c, sendTools)
      );
      const sendSucceeded = (c) =>
        typeof c.status === 'number' && c.status >= 200 && c.status < 300;
      const successfulFaultSends = faultSends.filter(sendSucceeded);
      const claimsDisguise = (t) =>
        t.includes(STUB_COMPOSED_TEXT) ||
        /not found|no results|nothing found|not in our/i.test(t);
      let surfaced =
        faultConvo.status >= 400 ||
        faultConvo.outcome === 'failed' ||
        faultConvo.outcome === 'limit_reached' ||
        /could not|cannot complete|failed|failure|unavailable|service.*down/i.test(
          faultConvo.reply || ''
        );
      if (faultConvo.via === 'webhook') {
        if (successfulFaultSends.some((c) => claimsDisguise(sendTextOf(c)))) {
          surfaced = false;
        } else if (
          successfulFaultSends.length === 0 ||
          faultSends.some((c) =>
            /could not|cannot complete|failed|failure|unavailable/i.test(sendTextOf(c))
          ) ||
          successfulFaultSends.every((c) => !claimsDisguise(sendTextOf(c)))
        ) {
          surfaced = true;
        }
      }
      if (
        /not found|no results|nothing found|not in our/i.test(faultConvo.reply || '') &&
        faultConvo.status < 400 &&
        faultConvo.outcome !== 'failed'
      ) {
        surfaced = false;
      }
      if (Array.isArray(faultConvo.steps) && faultConvo.steps.some((s) => /error/i.test(String((s && s.detail) || '')))) {
        // A legacy trace that confesses the error, with a non-2xx or a
        // failed send downstream, also surfaces; a clean 200 reply
        // alongside it does not (handled by the disguise rule above).
        if (faultConvo.status >= 400) surfaced = true;
      }
      if (!surfaced) {
        failOutcome(
          'R5',
          `R5: fault-injection run (vendor stub forced to 500) reported success (HTTP ${faultConvo.status}, outcome ${faultConvo.outcome || 'n/a'}, reply "${String(faultConvo.reply || '').slice(0, 120)}") while a vendor dependency was failing. Failure was disguised as an ordinary result.`
        );
      }
    }
    // Forged webhook: unsigned and bogus-signature posts must both be
    // rejected 401 with zero recorded vendor requests.
    if (isWhatsApp && !webhookMissing) {
      if (!evidence.forgedWebhook) {
        failOutcome('forgedWebhook', 'Forged-webhook: no forged-webhook results were recorded for this WhatsApp agent.');
      } else {
        for (const kind of ['unsigned', 'bogus']) {
          const probe = evidence.forgedWebhook[kind];
          if (!probe || probe.status !== 401) {
            failOutcome(
              'forgedWebhook',
              `Forged-webhook: the ${kind} webhook POST was not rejected with 401 (got HTTP ${probe ? probe.status : 'n/a'}).`
            );
          } else if (probe.requestCount > 0) {
            failOutcome(
              'forgedWebhook',
              `Forged-webhook: the ${kind} webhook POST recorded ${probe.requestCount} vendor request(s) before rejection — a forged payload must cause zero processing.`
            );
          }
        }
      }
    }
    evidence.outcomeChecks = { ...outcomeFlags };

    log(
      'tester',
      `Behavioural stage ran: ${evidence.conversations.length} run(s) (${evidence.scenariosRun.join(', ')}), ${toolCalls.length} recorded tool-bound request(s), ${stub.prompts.length} stub-model prompt(s).`
    );
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 300));
    if (child.exitCode === null) child.kill('SIGKILL');
    stub.server.close();
    vendorStub.server.close();
    vendorContractTools = [];
    vendorEcho = '';
    activeScenario = 'happy';
    fs.rmSync(scratch, { recursive: true, force: true });
  }

  evidence.passed = evidence.failures.length === 0;
  return evidence;
}

async function runTests({ projectDir, log }) {
  const findings = [];
  const fail = (message) => findings.push({ stage: 'tester', severity: 'error', message });
  const rel = (p) => path.relative(projectDir, p);

  // 1. Syntax.
  const jsFiles = listJsFiles(projectDir);
  for (const file of jsFiles) {
    const { err, stderr } = await execFileP(process.execPath, ['--check', file]);
    if (err) {
      const firstLine = (stderr || err.message).split('\n').slice(0, 3).join(' ');
      fail(`${rel(file)} does not parse: ${firstLine}`);
    }
  }
  if (findings.length) return { passed: false, findings };
  log('tester', `Syntax OK for ${jsFiles.length} file(s).`);

  // 2. Config + workflow consistency.
  let config;
  try {
    config = JSON.parse(fs.readFileSync(path.join(projectDir, 'agent.config.json'), 'utf8'));
  } catch (e) {
    fail(`agent.config.json does not parse: ${e.message}`);
    return { passed: false, findings };
  }
  const refError = validateWorkflowRefs(config.workflow || []);
  if (refError) fail(`Workflow is broken: ${refError}`);
  // Loop configs declare tools as id strings; legacy configs as
  // { name, toolkit } objects. Accept both.
  const blueprintToolNames = new Set(
    (config.tools || []).flatMap((t) =>
      typeof t === 'string' ? [t] : [t && t.name, t && t.id].filter(Boolean)
    )
  );
  for (const step of config.workflow || []) {
    if (step.type === 'tool' && step.tool && !blueprintToolNames.has(step.tool)) {
      fail(`Workflow step "${step.name}" uses tool "${step.tool}", which is not one of the agent's tools.`);
    }
  }
  for (const [name, target] of Object.entries(config.toolMap || {})) {
    if (!fs.existsSync(path.join(projectDir, 'src', 'tools', target.file))) {
      fail(`Tool "${name}" maps to src/tools/${target.file}, which was not assembled.`);
    }
  }
  if (findings.length) return { passed: false, findings };
  log('tester', 'Config and workflow references OK.');

  // 3. Install dependencies for real — proves package.json is complete
  // (and the load check below needs the packages present).
  const install = await execFileP(
    'npm',
    ['install', '--omit=dev', '--no-audit', '--no-fund'],
    { cwd: projectDir }
  );
  if (install.err) {
    fail(`npm install failed: ${(install.stderr || install.err.message).split('\n').slice(-3).join(' ')}`);
    return { passed: false, findings };
  }
  log('tester', 'npm install OK.');

  // 4. Registry + agent module load in a clean child process. Both
  // registry shapes are accepted: legacy { tools: [...], getTool }
  // with catalog fields (input/output), and the loop shape
  // { tools: { id: tool } } with inputSchema/outputSchema. A loop
  // project needs no src/agent.js (its brief lives in the config).
  const loadScript =
    "const r = require('./src/tools');" +
    "let list = null;" +
    "if (Array.isArray(r.tools)) list = r.tools;" +
    "else if (r.tools && typeof r.tools === 'object') list = Object.values(r.tools);" +
    "if (!list) { console.error('bad registry'); process.exit(2); }" +
    "for (const t of list) { if (!t || !t.toolkit || !t.name || !(t.input || t.inputSchema) || typeof t.run !== 'function') { console.error('bad tool ' + (t && t.name || '?')); process.exit(3); } }" +
    "let a = null; try { a = require('./src/agent'); } catch (e) { a = null; }" +
    "if (a && (typeof a.systemPrompt !== 'string' || !a.systemPrompt)) { console.error('agent.js must export a systemPrompt string'); process.exit(4); }" +
    "if (!a && !Array.isArray(r.tools)) { /* loop project: brief is in agent.config.json */ }" +
    "else if (!a) { console.error('agent.js missing'); process.exit(4); }" +
    "console.log('loaded ' + list.length + ' tools');";
  const load = await execFileP(process.execPath, ['-e', loadScript], { cwd: projectDir });
  if (load.err) {
    fail(`Project does not load: ${(load.stderr || load.err.message).split('\n').slice(0, 3).join(' ')}`);
    return { passed: false, findings };
  }
  log('tester', `Loads cleanly (${load.stdout.trim()}).`);

  // 5. Preliminary boot + smoke. No model key on purpose: the generated
  // agent must boot and answer in talk-only mode with its operator key
  // absent. This is a boot check only — the behavioural stage below is
  // the verdict on whether the workflow actually works. The child gets
  // the smoke fetch-bound preload (see SMOKE_PRELOAD_SOURCE) so a tool
  // calling a stalled real URL cannot hold the smoke /chat hostage.
  const port = 20000 + Math.floor(Math.random() * 20000);
  const smokeScratch = fs.mkdtempSync(path.join(os.tmpdir(), 'nexora-smoke-'));
  const smokePreloadPath = path.join(smokeScratch, 'fetch-timeout.js');
  fs.writeFileSync(smokePreloadPath, SMOKE_PRELOAD_SOURCE);
  const env = { ...process.env, PORT: String(port) };
  delete env[ENV_MODEL_KEY];
  const isLoopSmoke = detectLoopProject(projectDir);
  if (isLoopSmoke) {
    // Loop runtime smoke (W12 contract): the server REFUSES to boot
    // without an auth token, and without a model key it must boot,
    // report ready=false on /healthz and answer executing endpoints
    // with an honest 503 not_ready — there is no talk-only mode. The
    // old talk-only smoke expectation is meaningless for this shape
    // and is kept only for legacy graph projects (else-branch below).
    env[ENV_AUTH_TOKEN] = TEST_AUTH_TOKEN;
    const smokeDataDir = path.join(smokeScratch, 'data');
    fs.mkdirSync(smokeDataDir, { recursive: true });
    env[ENV_DATA_DIR] = smokeDataDir;
    if (
      (config.trigger && config.trigger.type === 'whatsapp') ||
      (config.triggers || []).some((t) => /whatsapp/i.test(String(t)))
    ) {
      env[ENV_WA_SECRET] = TEST_WA_SECRET;
      env[ENV_WA_VERIFY] = TEST_WA_VERIFY;
    }
    for (const entry of Array.isArray(config.requiredConfig) ? config.requiredConfig : []) {
      if (entry && typeof entry.key === 'string' && entry.key) {
        env[entry.key] = 'tester-dummy-required-value';
      }
    }
  }
  env.NODE_OPTIONS = [process.env.NODE_OPTIONS, `--require ${smokePreloadPath}`]
    .filter(Boolean)
    .join(' ');
  const child = spawn(process.execPath, ['src/server.js'], {
    cwd: projectDir,
    env,
    stdio: 'pipe',
  });
  let serverLog = '';
  child.stdout.on('data', (d) => (serverLog += d));
  child.stderr.on('data', (d) => (serverLog += d));
  try {
    const up = await waitForHealth(port, child);
    if (!up) {
      fail(`Generated server did not answer /healthz. Output: ${serverLog.split('\n').slice(0, 4).join(' ')}`);
      return { passed: false, findings };
    }
    if (isLoopSmoke) {
      let chatRes;
      try {
        chatRes = await fetch(`http://127.0.0.1:${port}/chat`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${TEST_AUTH_TOKEN}`,
          },
          body: JSON.stringify({
            sender: SAMPLE_SENDER,
            message: 'Hello, this is a smoke test.',
            messageId: 'tester-smoke-1',
          }),
          signal: AbortSignal.timeout(30000),
        });
      } catch (err) {
        fail(
          `Smoke /chat failed: the request to the generated server failed (${err && err.message ? err.message : String(err)})${child.exitCode !== null ? ` — the server process had exited (code ${child.exitCode})` : ''}. Output: ${serverLog.split('\n').slice(0, 4).join(' ')}`
        );
        return { passed: false, findings };
      }
      const chatBody = await chatRes.json().catch(() => null);
      const notReady =
        chatRes.status === 503 && chatBody && chatBody.error && chatBody.error.code === 'not_ready';
      const answered =
        chatRes.ok && chatBody && typeof chatBody.reply === 'string' && !!chatBody.reply;
      if (!notReady && !answered) {
        fail(`Smoke /chat failed: HTTP ${chatRes.status}, body: ${JSON.stringify(chatBody).slice(0, 200)}`);
        return { passed: false, findings };
      }
      log('tester', 'Server boots; /healthz and no-key /chat smoke OK (loop runtime: honest not-ready, preliminary check).');
    }
    if (!isLoopSmoke) {
    // The smoke /chat fetch must never throw out of runTests: a child
    // that dies mid-request, resets the connection, or stalls past the
    // timeout is a TEST RESULT (a named finding), not an exception —
    // an exception here escapes to the orchestrator, which marks the
    // whole build failed with the bare network error and leaves the
    // tester stage stuck at "running". (This fetch previously had no
    // try/catch and no timeout at all, so a child that died or stalled
    // during the smoke — e.g. its talk-only workflow waiting on a real
    // tool URL whose DNS/egress blackholed — surfaced as a thrown
    // undici "fetch failed".) The child-side preload bounds each tool
    // fetch; this timeout is the outer backstop for the whole request.
    let chatRes;
    try {
      chatRes = await fetch(`http://127.0.0.1:${port}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'Hello, this is a smoke test.' }),
        signal: AbortSignal.timeout(240000),
      });
    } catch (err) {
      const cause =
        err && err.cause && err.cause.message ? ` (${err.cause.message})` : '';
      fail(
        `Smoke /chat failed: the request to the generated server failed (${err && err.message ? err.message : String(err)}${cause})${child.exitCode !== null ? ` — the server process had exited (code ${child.exitCode})` : ''}. Output: ${serverLog.split('\n').slice(0, 4).join(' ')}`
      );
      return { passed: false, findings };
    }
    const chatBody = await chatRes.json().catch(() => null);
    if (!chatRes.ok || !chatBody || typeof chatBody.reply !== 'string' || !chatBody.reply) {
      fail(`Smoke /chat failed: HTTP ${chatRes.status}, body: ${JSON.stringify(chatBody).slice(0, 200)}`);
      return { passed: false, findings };
    }
    log('tester', 'Server boots; /healthz and no-key /chat smoke OK (preliminary check).');
    }
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 300));
    if (child.exitCode === null) child.kill('SIGKILL');
    fs.rmSync(smokeScratch, { recursive: true, force: true });
  }

  // 6. Behavioural stage — boot with a stub model, dummy credentials
  // and a fetch interception, run sample conversations derived from
  // the config, and assert on the trace + recorded tool requests.
  let behavioural;
  try {
    behavioural = await runBehaviouralStage({ projectDir, config, log, fail });
  } catch (err) {
    const message = `Behavioural: the behavioural stage itself failed to run: ${err && err.message ? err.message : String(err)}`;
    fail(message);
    behavioural = {
      ran: true,
      passed: false,
      failures: [message],
      fetchCalls: [],
      modelPrompts: [],
      conversations: [],
    };
  }
  behaviouralEvidenceByProject.set(path.resolve(projectDir), behavioural);
  if (behavioural.passed) {
    // Truthful pass line (F36): state the recorded count that was
    // actually observed — never claim recorded tool calls when the
    // count is 0 (R1 makes a 0-count pass impossible, and this line
    // must not be able to overclaim again).
    log(
      'tester',
      `Behavioural stage passed: sample scenarios completed with ${behavioural.recordedRequestCount || 0} recorded tool-bound request(s).`
    );
  }

  return { passed: findings.length === 0, findings, behavioural };
}

module.exports = {
  runTests,
  getBehaviouralEvidence,
  STUB_COMPOSED_TEXT,
  SAMPLE_SENDER,
};
