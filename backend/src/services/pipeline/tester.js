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
//     Sample conversations are derived from the project's config: a
//     WhatsApp-trigger agent is exercised through POST /webhook/whatsapp
//     with a Meta-shaped payload (falling back to /chat when the project
//     has no webhook route), any other agent through POST /chat with a
//     sender payload; a follow-up message runs on the same conversation.
//     The stage FAILS with named findings when the trace shows an error
//     or a skipped step, a tool-bound request carries the literal
//     'default_recipient' placeholder or an empty required field, a step
//     config names fields the mapped tool's schema does not have, the
//     sent user-facing text is empty or a raw JSON dump, or a workflow
//     with tool steps records no tool call at all. It also fails when a
//     response/compose step runs before a send step but the text that
//     actually goes out is not the model-composed output from the same
//     run — the static-handler-fallback class (FINAL-F1: the composed
//     reply existed as the run's reply, yet the send carried a
//     hardcoded literal like 'Hello!').
// Findings are returned, not thrown, so the orchestrator can feed them
// to the Builder for a repair round. The behavioural evidence is also
// stashed in-process (see getBehaviouralEvidence) so the Auditor, which
// the orchestrator invokes right after the Tester in the same process,
// can consume it and fail closed when it is absent.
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
const SAMPLE_SENDER = '+15550001111';
const SAMPLE_CONVERSATION_ID = 'behavioural-test-conversation';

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

function startStubModel() {
  const prompts = [];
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
      const text = stubModelTextFor(promptText, body);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(geminiResponseJson(text)));
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, prompts, port: server.address().port });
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
const FETCH_PRELOAD_SOURCE = `'use strict';
const fs = require('fs');
const LOG = process.env.NEXORA_TEST_FETCH_LOG;
const STUB_TEXT = ${JSON.stringify(STUB_COMPOSED_TEXT)};
const originalFetch = globalThis.fetch;
function record(entry) {
  if (!LOG) return;
  try { fs.appendFileSync(LOG, JSON.stringify(entry) + '\\n'); } catch (e) {}
}
function cannedVendorResponse() {
  const body = {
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
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}
function geminiStubResponse(requestBodyText) {
  let promptText = '';
  try {
    const body = JSON.parse(requestBodyText || '{}');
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
  record({ url, method, body: parsedBody, rawBody: rawBody ? rawBody.slice(0, 8000) : null });
  if (host === 'generativelanguage.googleapis.com') {
    return geminiStubResponse(rawBody);
  }
  return cannedVendorResponse();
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

const STUB_ACCESS_TOKEN = 'nexora-stub-access-token';
const STUB_GOOGLE_FILE = {
  id: 'stub-file-1',
  name: 'Stub Document',
  mimeType: 'application/vnd.google-apps.document',
  modifiedTime: '2024-01-01T00:00:00.000Z',
  webViewLink: 'https://docs.google.com/document/d/stub-file-1',
};

function googleStubBodyFor(u, method) {
  const p = u.pathname;
  // Drive v3.
  if (p.includes('/drive/v3/files')) {
    if (method === 'GET' && /\/drive\/v3\/files\/?$/.test(p)) {
      return { kind: 'drive#fileList', incompleteSearch: false, files: [STUB_GOOGLE_FILE] };
    }
    return STUB_GOOGLE_FILE; // get/create/update return the file resource
  }
  if (p.includes('/drive/v3/')) {
    return { ...cannedVendorBody(), files: [STUB_GOOGLE_FILE] };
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
  // Generic googleapis fallback: canned body plus the common list
  // shapes, so an unlisted Google tool still parses something sane.
  return {
    ...cannedVendorBody(),
    files: [STUB_GOOGLE_FILE],
    items: [],
    messages: [{ id: 'stub-msg-1', threadId: 'stub-thread-1' }],
  };
}

function vendorStubBodyFor(urlString, method) {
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
    return googleStubBodyFor(u, method);
  }
  return cannedVendorBody();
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
      if (fetchLogPath && originalUrl) {
        try {
          fs.appendFileSync(
            fetchLogPath,
            JSON.stringify({
              url: originalUrl,
              method: req.method,
              body: parsedBody,
              rawBody: rawBody ? rawBody.slice(0, 8000) : null,
              via: 'transport',
            }) + '\n'
          );
        } catch (e) {
          /* recording must never break the stub answer */
        }
      }
      const body = vendorStubBodyFor(originalUrl, req.method);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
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
      if (!provided && unknown.length) {
        fail(
          `Behavioural: workflow step "${step.name}" never supplies the required field "${field}" of tool "${mapping.catalogName}" (it passes "${unknown.join('", "')}" instead).`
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

function metaWhatsAppPayload(message, idSuffix) {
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
              contacts: [{ wa_id: '15550001111' }],
              messages: [
                {
                  from: SAMPLE_SENDER,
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
// When one of these shows up as a behavioural step error, the call
// reached a real vendor with the Tester's dummy credentials — see the
// classification in runBehaviouralStage.
const VENDOR_AUTH_REJECTION =
  /invalid_client|invalid_grant|unauthorized_client|invalid credentials|authentication failed|\b401\b/i;
function isVendorAuthRejection(detail) {
  return VENDOR_AUTH_REJECTION.test(String(detail || ''));
}

async function runBehaviouralStage({ projectDir, config, log, fail }) {
  const evidence = {
    ran: true,
    passed: false,
    failures: [],
    fetchCalls: [],
    modelPrompts: [],
    conversations: [],
  };
  const failB = (message) => {
    if (evidence.failures.includes(message)) return;
    evidence.failures.push(message);
    fail(message);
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

  const stub = await startStubModel();
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'nexora-tester-'));
  const preloadPath = path.join(scratch, 'fetch-intercept.js');
  const fetchLogPath = path.join(scratch, 'fetch-log.jsonl');
  fs.writeFileSync(preloadPath, FETCH_PRELOAD_SOURCE);
  // Vendor stub server: receives the child's redirected http/https
  // (SDK-transport) calls and records them into fetchLogPath.
  const vendorStub = await startVendorStub(fetchLogPath);

  const port = await getFreePort();
  const env = {
    ...process.env,
    ...dummyCredentialEnv(projectDir),
    PORT: String(port),
    GEMINI_API_KEY: 'tester-stub-model-key',
    GEMINI_BASE_URL: `http://127.0.0.1:${stub.port}/v1beta`,
    NEXORA_TEST_FETCH_LOG: fetchLogPath,
    NEXORA_TEST_STUB_PORT: String(vendorStub.port),
    NODE_OPTIONS: [process.env.NODE_OPTIONS, `--require ${preloadPath}`]
      .filter(Boolean)
      .join(' '),
  };
  const child = spawn(process.execPath, ['src/server.js'], {
    cwd: projectDir,
    env,
    stdio: 'pipe',
  });
  let serverLog = '';
  child.stdout.on('data', (d) => (serverLog += d));
  child.stderr.on('data', (d) => (serverLog += d));

  const postJson = async (pathname, body) => {
    const res = await fetch(`http://127.0.0.1:${port}${pathname}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    });
    const data = await res.json().catch(() => null);
    return { status: res.status, data };
  };

  try {
    const up = await waitForHealth(port, child);
    if (!up) {
      failB(
        `Behavioural: generated server did not answer /healthz with the stub model configured. Output: ${serverLog.split('\n').slice(0, 4).join(' ')}`
      );
      return evidence;
    }

    const toolSteps = (config.workflow || []).filter((s) => s.type === 'tool');
    const isWhatsApp =
      Object.values(config.toolMap || {}).some((t) => t.toolkit === 'whatsapp') ||
      (config.triggers || []).some((t) => /whatsapp/i.test(String(t)));
    const messages = [
      'Hello, please search for the latest info on my order.',
      'Follow-up: please search again and send me the update.',
    ];
    let conversationId = SAMPLE_CONVERSATION_ID;
    let webhookMissing = false;

    for (let i = 0; i < messages.length; i++) {
      const message = messages[i];
      let via = 'chat';
      let result = null;
      if (isWhatsApp && !webhookMissing) {
        via = 'webhook';
        result = await postJson('/webhook/whatsapp', metaWhatsAppPayload(message, i + 1)).catch(
          (e) => ({ status: 0, data: null, error: e })
        );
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
        result = await postJson('/chat', {
          message,
          payload: { sender: SAMPLE_SENDER, from: SAMPLE_SENDER, message },
          conversationId,
        }).catch((e) => ({ status: 0, data: null, error: e }));
      }
      if (result.data && typeof result.data.conversationId === 'string') {
        conversationId = result.data.conversationId;
      }
      // Normalise the two response shapes: /chat and /trigger return
      // { reply, steps, conversationId }; /webhook/whatsapp returns
      // { ok, results: [{ sender, reply, steps }] } (one entry per
      // incoming message in the payload).
      let reply = result.data && typeof result.data.reply === 'string' ? result.data.reply : null;
      let steps = result.data && Array.isArray(result.data.steps) ? result.data.steps : null;
      if (result.data && Array.isArray(result.data.results)) {
        steps = result.data.results.flatMap((r) => (r && Array.isArray(r.steps) ? r.steps : []));
        const firstReply = result.data.results
          .map((r) => r && r.reply)
          .find((r) => typeof r === 'string');
        reply = firstReply != null ? firstReply : null;
        if (result.data.ok === false) {
          failB(
            `Behavioural: the /webhook/whatsapp sample conversation ${i + 1} reported ok:false (${result.data.error || 'webhook failed'}).`
          );
        }
      }
      const convo = { via, status: result.status, reply, steps };
      evidence.conversations.push(convo);

      if (result.status < 200 || result.status >= 300) {
        failB(
          `Behavioural: sample conversation ${i + 1} via ${via} failed with HTTP ${result.status}${result.error ? ` (${result.error.message})` : ''}, body: ${JSON.stringify(result.data).slice(0, 200)}.`
        );
        continue;
      }
      if (!convo.steps) {
        failB(
          `Behavioural: sample conversation ${i + 1} via ${via} returned no steps trace — the workflow execution cannot be verified.`
        );
        continue;
      }
      for (const step of convo.steps) {
        const detail = String((step && step.detail) || '');
        if (/error/i.test(detail) || /skipped/i.test(detail)) {
          if (isVendorAuthRejection(detail)) {
            // A vendor auth rejection under the Tester's dummy
            // credentials means a vendor call escaped the stub
            // environment and reached the real vendor — the suspect
            // is the Tester's stub environment, not the generated
            // code, and no Builder repair round can fix it. Say so,
            // instead of presenting it as a generated-code defect.
            failB(
              `Behavioural: step "${step.name}" (${step.id}) reported "${detail}" during sample conversation ${i + 1} — a vendor authentication rejection. The behavioural stage runs every tool on dummy test credentials behind stubbed vendor responses, so this points at the Tester's stub environment, not at the generated code.`
            );
          } else {
            failB(
              `Behavioural: step "${step.name}" (${step.id}) reported "${detail}" during sample conversation ${i + 1}.`
            );
          }
        }
      }
      if (typeof convo.reply === 'string') {
        if (!convo.reply.trim()) {
          failB(`Behavioural: sample conversation ${i + 1} produced an empty reply.`);
        } else {
          try {
            const parsed = JSON.parse(convo.reply);
            if (parsed && typeof parsed === 'object') {
              failB(
                `Behavioural: sample conversation ${i + 1} reply is a raw JSON dump, not composed text: ${convo.reply.slice(0, 120)}`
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

    // ---- Network-edge assertions on the recorded fetch calls --------
    let fetchCalls = [];
    try {
      fetchCalls = fs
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
      fetchCalls = [];
    }
    evidence.fetchCalls = fetchCalls;
    evidence.modelPrompts = [
      ...stub.prompts,
      ...fetchCalls
        .filter((c) => {
          try {
            return new URL(c.url).hostname === 'generativelanguage.googleapis.com';
          } catch (e) {
            return false;
          }
        })
        .map((c) => extractGeminiText(c.body || {})),
    ];
    // Infrastructure calls are recorded as evidence but are not tool
    // calls: the model host, and OAuth token endpoints (an auth
    // exchange alone does not prove a workflow tool ran).
    const INFRA_HOSTS = new Set([
      'generativelanguage.googleapis.com',
      'oauth2.googleapis.com',
      'accounts.google.com',
      'sts.googleapis.com',
    ]);
    const toolCalls = fetchCalls.filter((c) => {
      let host = '';
      try {
        host = new URL(c.url).hostname;
      } catch (e) {}
      return !INFRA_HOSTS.has(host);
    });

    for (const call of toolCalls) {
      const haystack = `${JSON.stringify(call.body) || ''}\n${call.rawBody || ''}`;
      if (haystack.includes('default_recipient')) {
        failB(
          `Behavioural: a tool-bound request to ${call.url} contains the literal placeholder "default_recipient" — the recipient was never resolved from the trigger payload.`
        );
      }
      let host = '';
      try {
        host = new URL(call.url).hostname;
      } catch (e) {}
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

    // ---- Composed-reply assertion (FINAL-F1) -----------------------
    // When a response step runs before a tool (send) step, or the send
    // step itself carries a compose directive, the workflow's contract
    // is that the outgoing text IS the model-composed output. In this
    // stage every model composition deterministically returns
    // STUB_COMPOSED_TEXT, and each sample conversation's reply is a
    // composed output from the same run — so a sent text carries the
    // composed output iff it contains one of those texts (or is itself
    // a substantial excerpt of one). A static handler fallback that
    // ignores the composed reply (e.g. 'Hello!') fails here by name,
    // even though it is non-empty and not a JSON dump.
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
          let host = '';
          try {
            host = new URL(call.url).hostname;
          } catch (e) {}
          if (
            host === 'graph.facebook.com' &&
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
          if (!sent.text.trim()) continue; // empty text is already a named finding above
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

    if (toolSteps.length) {
      const traceShowsToolCall = evidence.conversations.some(
        (c) =>
          Array.isArray(c.steps) &&
          c.steps.some((s) => /^called /.test(String((s && s.detail) || '')))
      );
      if (!toolCalls.length && !traceShowsToolCall) {
        failB(
          `Behavioural: the workflow has ${toolSteps.length} tool step(s) but no tool call was recorded during the sample conversations — the workflow never actually ran its tools.`
        );
      }
    }

    log(
      'tester',
      `Behavioural stage ran: ${evidence.conversations.length} sample conversation(s), ${toolCalls.length} tool-bound request(s) recorded, ${stub.prompts.length} stub-model prompt(s).`
    );
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 300));
    if (child.exitCode === null) child.kill('SIGKILL');
    stub.server.close();
    vendorStub.server.close();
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
  const blueprintToolNames = new Set((config.tools || []).map((t) => t.name));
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

  // 4. Registry + agent module load in a clean child process.
  const loadScript =
    "const r = require('./src/tools'); const a = require('./src/agent');" +
    "if (!Array.isArray(r.tools) || typeof r.getTool !== 'function') { console.error('bad registry'); process.exit(2); }" +
    "for (const t of r.tools) { if (!t.toolkit || !t.name || !t.input || typeof t.run !== 'function') { console.error('bad tool ' + (t.name || '?')); process.exit(3); } }" +
    "if (!a || typeof a.systemPrompt !== 'string' || !a.systemPrompt) { console.error('agent.js must export a systemPrompt string'); process.exit(4); }" +
    "console.log('loaded ' + r.tools.length + ' tools');";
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
  delete env.GEMINI_API_KEY;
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
    log('tester', 'Behavioural stage passed: sample conversations completed with clean traces and recorded tool calls.');
  }

  return { passed: findings.length === 0, findings, behavioural };
}

module.exports = {
  runTests,
  getBehaviouralEvidence,
  STUB_COMPOSED_TEXT,
  SAMPLE_SENDER,
};
