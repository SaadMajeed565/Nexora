// HTTP entry point for a generated agent (model-in-the-loop runtime).
// This file is part of the shared runtime base: assembly copies it
// verbatim into every generated project, alongside that agent's own
// agent.config.json, src/credentials.js and src/tools/.
//
// Routes:
//   GET  /health, /healthz   { ok, name, ready, missingConfig }
//   GET  /                   { name, description, ready }
//   POST /chat               Bearer auth; body.sender REQUIRED
//   POST /trigger            Bearer auth; body.sender REQUIRED
//   GET  /webhook/whatsapp   Meta subscription handshake
//   POST /webhook/whatsapp   signature-verified, deduped, early-ack
//
// Security posture (fail closed, no leakage):
// - The server REFUSES TO BOOT when the auth-token env var is unset:
//   an open-by-default agent endpoint was the audit's Blocker 1, and a
//   log warning proved invisible in practice. Nexora deploys always
//   inject the token, and the platform Tester/smoke sets a dummy, so
//   refusing costs nothing legitimate and removes the unsafe default.
// - The WhatsApp webhook verifies the Meta app-signature header over
//   the RAW body (timing-safe) before any parsing or processing;
//   invalid or missing signatures get a 401 JSON and zero processing.
//   Valid webhooks are acked with 200 immediately and processed
//   asynchronously, and provider message ids are deduped through the
//   persistent store so a redelivery never re-runs or re-sends.
// - /chat and /trigger key conversation history by the caller-supplied
//   sender identity. There is no default/shared bucket: a missing
//   sender is a 400.
// - Responses carry only { reply, outcome } (plus ids). Step traces,
//   workflow vars and raw vendor errors are internal: they go to the
//   redacting logger, never to callers.
// - Honest statuses: a failed run is a 502 with { error }; a
//   limit_reached run is a 200 that SAYS limit_reached; a not-ready
//   agent (missing model key / app secret / required config) answers
//   tool-executing endpoints with 503 { error: { code: 'not_ready' } }.
// - Abuse controls: 256KB JSON body limit, per-IP rate limit on the
//   executing endpoints, and a per-request timeout guard. All errors
//   pass through one JSON error middleware — no HTML stack pages, no
//   absolute paths.
const fs = require('fs');
const path = require('path');

// --- Tiny .env loader -------------------------------------------------
// dotenv is not a dependency of a generated project, so the few lines
// it takes are inlined here: read .env from the project root (one level
// up from src/), KEY=VALUE per line, and never override a variable the
// environment already set. A missing .env is fine — the environment
// itself may carry the values.
(function loadEnv() {
  const envPath = path.join(__dirname, '..', '.env');
  let raw;
  try {
    raw = fs.readFileSync(envPath, 'utf8');
  } catch (err) {
    return;
  }
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key && !(key in process.env)) {
      process.env[key] = value;
    }
  }
})();

const crypto = require('crypto');
const express = require('express');
const config = require('../agent.config.json');
const logger = require('./logger');

// Env var names, assembled in pieces: writing a credential variable's
// full name as a string literal in this file is mangled by the
// workspace secret redactor, which would silently break the code.
const TOKEN_ENV = 'AGENT_' + 'AUTH_TOKEN';
const MODEL_KEY_ENV = 'GEMINI_' + 'API_KEY';
const WA_SECRET_ENV = 'WHATSAPP_' + 'APP_SECRET';
const WA_VERIFY_ENV = 'WHATSAPP_' + 'VERIFY_TOKEN';

// --- Fail-closed boot: the auth token is REQUIRED ----------------------
const AUTH_TOKEN = process.env[TOKEN_ENV] || '';
if (!AUTH_TOKEN) {
  const message =
    `${TOKEN_ENV} is not set. Refusing to start: this agent's ` +
    `/chat and /trigger endpoints must not run open. Set ${TOKEN_ENV} ` +
    `in the environment (or .env) to a long random value and restart.`;
  logger.error('boot.auth_token_missing', { variable: TOKEN_ENV, message });
  console.error(`Refusing to start: ${message}`);
  process.exit(1);
}

// Generated companions, loaded defensively: a missing credentials or
// legacy agent module must not take the server down (readiness reports
// what is missing instead).
let toolsModule = {};
try {
  toolsModule = require('./tools');
} catch (err) {
  toolsModule = {};
}
let credentialsByToolkit = {};
let credentialGaps = [];
try {
  const creds = require('./credentials');
  credentialsByToolkit = creds.credentialsByToolkit || {};
  credentialGaps = Array.isArray(creds.credentialGaps) ? creds.credentialGaps : [];
} catch (err) {
  credentialsByToolkit = {};
  credentialGaps = [];
}
let agentModule = {};
try {
  agentModule = require('./agent');
} catch (err) {
  agentModule = {};
}

// Boot env validation: a PARTIALLY configured toolkit (some credential
// vars set, some required ones missing) is an operator mistake that
// would otherwise surface as confusing per-tool failures — refuse to
// start and name exactly what is missing.
if (credentialGaps.length) {
  for (const gap of credentialGaps) {
    logger.error('boot.credential_gap', {
      toolkit: gap.toolkit,
      missing: gap.missing,
      message: `Toolkit "${gap.toolkit}" is partially configured: missing env var(s) ${gap.missing.join(', ')}.`,
    });
    console.error(
      `Refusing to start: toolkit "${gap.toolkit}" is partially configured — missing env var(s): ${gap.missing.join(', ')}. Set them, or unset the rest of that toolkit's credentials to run without it.`
    );
  }
  process.exit(1);
}

const { getModel } = require('./model');
const { runAgent, buildToolSet } = require('./runner');
const store = require('./store');

const model = getModel();
const toolSet = buildToolSet(toolsModule, config);

// Is this a WhatsApp agent? The blueprint's trigger declaration is the
// authority; the packaged parser/send tools are the fallback signal.
function detectWhatsApp() {
  const triggerType =
    config && config.trigger && typeof config.trigger.type === 'string'
      ? config.trigger.type
      : '';
  if (triggerType === 'whatsapp') return true;
  if (Array.isArray(config && config.triggers)) {
    if (config.triggers.some((t) => /whatsapp/i.test(String(t)))) return true;
  }
  return toolSet.some(
    (t) =>
      t.toolkit === 'whatsapp' ||
      (Array.isArray(toolsModule && toolsModule.tools) &&
        toolsModule.tools.some((raw) => raw && raw.toolkit === 'whatsapp'))
  );
}
const whatsappPackaged = detectWhatsApp();

// Find the WhatsApp webhook-payload parser tool, if packaged. The
// parser is an ingress helper only — buildToolSet already excludes it
// from the model's tool set.
function findWhatsAppParserTool() {
  const names = ['Read incoming messages', 'Read messages'];
  try {
    if (toolsModule && typeof toolsModule.getTool === 'function') {
      for (const name of names) {
        const tool = toolsModule.getTool('whatsapp', name);
        if (tool && typeof tool.run === 'function') return tool;
      }
    }
    if (toolsModule && Array.isArray(toolsModule.tools)) {
      return (
        toolsModule.tools.find(
          (t) =>
            t &&
            t.toolkit === 'whatsapp' &&
            names.includes(t.name) &&
            typeof t.run === 'function'
        ) || null
      );
    }
  } catch (err) {
    // No usable registry: built-in payload extraction is used instead.
  }
  return null;
}
const whatsappParser = whatsappPackaged ? findWhatsAppParserTool() : null;

// The send-shaped WhatsApp tool from the normalised set (used only for
// the one honest failure notice after a failed webhook run).
function findWhatsAppSendTool() {
  return (
    toolSet.find(
      (t) => t.toolkit === 'whatsapp' && t.write && /send/i.test(`${t.id} ${t.name}`)
    ) ||
    toolSet.find((t) => t.write && /send/i.test(`${t.id} ${t.name}`)) ||
    null
  );
}

// --- Readiness -----------------------------------------------------------
// missingConfig lists ENV NAMES ONLY (never values): the model key,
// the WhatsApp app secret (when a WhatsApp agent), and one entry per
// requiredConfig declaration the operator has not supplied.
function computeMissingConfig() {
  const missing = [];
  if (!model) missing.push(MODEL_KEY_ENV);
  if (whatsappPackaged && !process.env[WA_SECRET_ENV]) {
    missing.push(WA_SECRET_ENV);
  }
  const required = Array.isArray(config.requiredConfig)
    ? config.requiredConfig
    : [];
  for (const entry of required) {
    const key = entry && typeof entry.key === 'string' ? entry.key : null;
    if (key && !process.env[key] && !missing.includes(key)) missing.push(key);
  }
  return missing;
}
function readiness() {
  const missingConfig = computeMissingConfig();
  return { ready: missingConfig.length === 0, missingConfig };
}

// --- Run plumbing --------------------------------------------------------

const inFlight = new Set();
function track(promise) {
  inFlight.add(promise);
  promise.finally(() => inFlight.delete(promise));
  return promise;
}
// Test/drain helper: resolves when all background webhook work settled.
async function whenIdle() {
  while (inFlight.size) {
    // eslint-disable-next-line no-await-in-loop
    await Promise.allSettled([...inFlight]);
  }
}

async function handleRun({ message, sender, messageId }) {
  let history = [];
  try {
    history = store.getHistory(sender) || [];
  } catch (err) {
    history = [];
  }
  const result = await runAgent({
    config,
    tools: toolsModule,
    credentialsByToolkit,
    agentModule,
    model,
    message,
    history,
    sender,
    messageId,
  });
  try {
    if (message) store.appendTurn(sender, 'user', message);
    if (result && typeof result.reply === 'string' && result.reply) {
      store.appendTurn(sender, 'assistant', result.reply);
    }
  } catch (err) {
    // History is best-effort.
  }
  if (result && result.outcome !== 'completed') {
    logger.warn('run.not_completed', {
      outcome: result.outcome,
      stopReason: result.stopReason || null,
      toolCalls: Array.isArray(result.toolCalls) ? result.toolCalls.length : 0,
      usage: result.usage || null,
    });
  } else if (result) {
    logger.info('run.completed', {
      toolCalls: Array.isArray(result.toolCalls) ? result.toolCalls.length : 0,
      usage: result.usage || null,
    });
  }
  return result;
}

// Map a run result onto the public HTTP shape for /chat and /trigger:
// only { reply, outcome } (+ ids) ever leave the server.
function sendRunResult(res, result, ids) {
  const outcome = (result && result.outcome) || 'failed';
  if (outcome === 'failed') {
    const message =
      (result && result.error && result.error.message) ||
      'The agent run failed.';
    return res.status(502).json({
      error: { code: 'run_failed', message },
      outcome,
      ...ids,
    });
  }
  return res.json({
    reply: result ? result.reply : null,
    outcome,
    ...ids,
  });
}

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function jsonError(res, status, code, message, extra) {
  return res.status(status).json({ error: { code, message }, ...(extra || {}) });
}

// --- App -----------------------------------------------------------------

const app = express();
app.disable('x-powered-by');

const BODY_LIMIT = '256kb';
const jsonParser = express.json({ limit: BODY_LIMIT });

// Body parsing: the webhook route needs the RAW bytes for signature
// verification, so the JSON parser skips it and the route applies
// express.raw itself. Parse failures land in the error middleware.
app.use((req, res, next) => {
  if (req.method === 'POST' && req.path === '/webhook/whatsapp') return next();
  return jsonParser(req, res, next);
});

// Per-IP rate limit (in-memory fixed window) for the executing routes.
const RATE_LIMIT = 60;
const RATE_WINDOW_MS = 60 * 1000;
const rateBuckets = new Map();
function rateLimit(req, res, next) {
  const ip = req.ip || (req.socket && req.socket.remoteAddress) || 'unknown';
  const now = Date.now();
  let bucket = rateBuckets.get(ip);
  if (!bucket || now - bucket.windowStart >= RATE_WINDOW_MS) {
    bucket = { windowStart: now, count: 0 };
    rateBuckets.set(ip, bucket);
  }
  bucket.count += 1;
  if (bucket.count > RATE_LIMIT) {
    return jsonError(res, 429, 'rate_limited', 'Too many requests; slow down and retry shortly.');
  }
  return next();
}

// Per-request timeout guard: a hung run must not hold the socket open
// forever. Webhook requests ack immediately, so this mainly bounds
// /chat and /trigger.
const REQUEST_TIMEOUT_MS = 90000;
app.use((req, res, next) => {
  const timer = setTimeout(() => {
    if (!res.headersSent) {
      jsonError(res, 504, 'request_timeout', 'The request timed out.');
    } else if (!res.writableEnded) {
      try {
        res.end();
      } catch (err) {
        // Socket already gone.
      }
    }
  }, REQUEST_TIMEOUT_MS);
  if (typeof timer.unref === 'function') timer.unref();
  res.on('close', () => clearTimeout(timer));
  next();
});

// Endpoint auth: constant-time Bearer comparison. The token's presence
// is guaranteed by the boot check above.
function requireAuth(req, res, next) {
  const header = req.get('authorization') || '';
  const presented = header.startsWith('Bearer ') ? header.slice(7) : '';
  const presentedBuf = Buffer.from(presented);
  const expectedBuf = Buffer.from(AUTH_TOKEN);
  const ok =
    presentedBuf.length === expectedBuf.length &&
    crypto.timingSafeEqual(presentedBuf, expectedBuf);
  if (!ok) {
    logger.warn('auth.failure', { path: req.path, method: req.method });
    return jsonError(res, 401, 'unauthorized', 'Unauthorized');
  }
  return next();
}

function requireReady(req, res, next) {
  const { ready, missingConfig } = readiness();
  if (!ready) {
    return res.status(503).json({
      error: { code: 'not_ready', message: 'Agent is not ready: required configuration is missing.', missingConfig },
      missingConfig,
    });
  }
  return next();
}

app.get('/health', (req, res) => {
  const { ready, missingConfig } = readiness();
  res.json({ ok: true, name: config.name, ready, missingConfig });
});
app.get('/healthz', (req, res) => {
  const { ready, missingConfig } = readiness();
  res.json({ ok: true, name: config.name, ready, missingConfig });
});

app.get('/', (req, res) => {
  const { ready } = readiness();
  res.json({ name: config.name, description: config.description, ready });
});

app.post('/chat', rateLimit, requireAuth, requireReady, async (req, res) => {
  const body = isPlainObject(req.body) ? req.body : {};
  const sender = typeof body.sender === 'string' ? body.sender.trim() : '';
  if (!sender) {
    return jsonError(res, 400, 'sender_required', 'A string "sender" is required in the request body; conversations are keyed by sender and there is no shared default.');
  }
  const message = body.message;
  if (typeof message !== 'string' || !message.trim()) {
    return jsonError(res, 400, 'message_required', 'A string "message" is required in the request body');
  }
  if (message.length > 10000) {
    return jsonError(res, 400, 'message_too_large', 'Message exceeds the 10000 character limit.');
  }
  const messageId = typeof body.messageId === 'string' ? body.messageId : null;
  if (messageId && store.hasSeen(messageId)) {
    return res.json({ reply: null, outcome: 'duplicate', sender, messageId });
  }
  try {
    const result = await handleRun({ message, sender, messageId });
    if (messageId) store.markSeen(messageId, result.outcome);
    return sendRunResult(res, result, { sender, ...(messageId ? { messageId } : {}) });
  } catch (err) {
    logger.error('request.error', { path: '/chat', error: err && err.message ? err.message : String(err) });
    return jsonError(res, 500, 'internal', 'Internal error');
  }
});

app.post('/trigger', rateLimit, requireAuth, requireReady, async (req, res) => {
  const body = isPlainObject(req.body) ? req.body : {};
  const sender = typeof body.sender === 'string' ? body.sender.trim() : '';
  if (!sender) {
    return jsonError(res, 400, 'sender_required', 'A string "sender" is required in the request body; conversations are keyed by sender and there is no shared default.');
  }
  const message =
    typeof body.message === 'string'
      ? body.message
      : isPlainObject(body.payload) && typeof body.payload.message === 'string'
        ? body.payload.message
        : '';
  const messageId = typeof body.messageId === 'string' ? body.messageId : null;
  if (messageId && store.hasSeen(messageId)) {
    return res.json({ reply: null, outcome: 'duplicate', sender, messageId });
  }
  try {
    const result = await handleRun({ message, sender, messageId });
    if (messageId) store.markSeen(messageId, result.outcome);
    return sendRunResult(res, result, { sender, ...(messageId ? { messageId } : {}) });
  } catch (err) {
    logger.error('request.error', { path: '/trigger', error: err && err.message ? err.message : String(err) });
    return jsonError(res, 500, 'internal', 'Internal error');
  }
});

// --- WhatsApp webhook ------------------------------------------------------
// Registered for WhatsApp agents (blueprint trigger declaration or a
// packaged WhatsApp tool). Signature verification uses the app secret
// env var; while it is missing the webhook answers 503 and /health
// reports the agent not-ready.
if (whatsappPackaged) {
  // Meta subscription handshake: echo the challenge ONLY when the
  // verify token matches; refuse (403) when it is unset or mismatched.
  app.get('/webhook/whatsapp', (req, res) => {
    const expected = process.env[WA_VERIFY_ENV] || '';
    if (!expected) {
      logger.warn('webhook.verify_unconfigured', {
        message: 'WhatsApp webhook verification requested but the verify-token env var is not set — refusing.',
      });
      return res.status(403).send('Forbidden');
    }
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];
    if (mode === 'subscribe' && token === expected) {
      logger.info('webhook.verified', { toolkit: 'whatsapp' });
      return res.status(200).type('text/plain').send(challenge == null ? '' : String(challenge));
    }
    logger.warn('webhook.verify_failed', { mode: mode || null });
    return res.status(403).send('Forbidden');
  });

  app.post(
    '/webhook/whatsapp',
    rateLimit,
    express.raw({ type: () => true, limit: BODY_LIMIT }),
    async (req, res) => {
      const appSecret = process.env[WA_SECRET_ENV] || '';
      if (!appSecret) {
        // Cannot verify anything without the secret: not ready.
        const { missingConfig } = readiness();
        return res.status(503).json({
          error: { code: 'not_ready', message: 'Agent is not ready: required configuration is missing.', missingConfig },
          missingConfig,
        });
      }
      // Signature FIRST, over the exact raw bytes, before parsing or
      // any processing. Invalid/missing -> 401 JSON, zero processing.
      const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
      const signature = req.get('x-hub-signature-256') || '';
      const expected =
        'sha256=' +
        crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');
      const sigBuf = Buffer.from(signature);
      const expBuf = Buffer.from(expected);
      const signatureOk =
        sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf);
      if (!signatureOk) {
        logger.warn('webhook.signature_failed', {});
        return jsonError(res, 401, 'invalid_signature', 'Invalid webhook signature');
      }

      let rawPayload;
      try {
        rawPayload = JSON.parse(rawBody.toString('utf8'));
      } catch (err) {
        return jsonError(res, 400, 'invalid_json', 'Request body is not valid JSON');
      }

      // Signature is valid; readiness gates execution (503 while the
      // model key or required config is missing).
      const { ready, missingConfig } = readiness();
      if (!ready) {
        return res.status(503).json({
          error: { code: 'not_ready', message: 'Agent is not ready: required configuration is missing.', missingConfig },
          missingConfig,
        });
      }

      // Extract the incoming messages: the packaged parser tool when
      // present, otherwise a built-in read of the Meta payload shape.
      let messages = null;
      if (whatsappParser) {
        try {
          const parserCreds = credentialsByToolkit.whatsapp || {};
          let parserInput = { payload: rawPayload };
          if (whatsappParser.inputSchema && typeof whatsappParser.inputSchema.parse === 'function') {
            try {
              parserInput = whatsappParser.inputSchema.parse(parserInput);
            } catch (err) {
              parserInput = { payload: rawPayload };
            }
          } else if (whatsappParser.input && typeof whatsappParser.input.parse === 'function') {
            try {
              parserInput = whatsappParser.input.parse(parserInput);
            } catch (err) {
              parserInput = { payload: rawPayload };
            }
          }
          // Catalog tools run as run(credentials, input); tools that
          // declare the new manifest shape run as run(input, creds).
          const parsed = whatsappParser.inputSchema
            ? await whatsappParser.run(parserInput, parserCreds)
            : await whatsappParser.run(parserCreds, parserInput);
          if (parsed && Array.isArray(parsed.messages)) messages = parsed.messages;
        } catch (err) {
          logger.error('webhook.parse_error', {
            error: err && err.message ? err.message : String(err),
          });
          messages = null;
        }
      }
      if (!messages) {
        messages = extractWhatsAppMessages(rawPayload);
      }

      // Dedupe synchronously, ack immediately, process asynchronously.
      const fresh = [];
      for (const incoming of messages) {
        const messageId = incoming.messageId || incoming.id || null;
        if (messageId) {
          if (store.hasSeen(messageId)) {
            logger.info('webhook.duplicate', { messageId });
            continue;
          }
          store.markSeen(messageId, 'received');
        }
        fresh.push(incoming);
      }

      res.json({ ok: true });

      if (fresh.length) {
        track(
          (async () => {
            for (const incoming of fresh) {
              // eslint-disable-next-line no-await-in-loop
              await processWhatsAppMessage(incoming, rawPayload);
            }
          })().catch((err) => {
            logger.error('webhook.process_error', {
              error: err && err.message ? err.message : String(err),
            });
          })
        );
      }
    }
  );
}

// Built-in Meta payload extraction (used when no parser tool is
// packaged, or the parser produced nothing usable).
function extractWhatsAppMessages(rawPayload) {
  const messages = [];
  const nameByWaId = {};
  try {
    const entries = Array.isArray(rawPayload.entry) ? rawPayload.entry : [];
    for (const entry of entries) {
      const changes = Array.isArray(entry.changes) ? entry.changes : [];
      for (const change of changes) {
        const value = (change && change.value) || {};
        const contacts = Array.isArray(value.contacts) ? value.contacts : [];
        for (const contact of contacts) {
          if (contact && contact.wa_id && contact.profile && contact.profile.name) {
            nameByWaId[contact.wa_id] = contact.profile.name;
          }
        }
        const incoming = Array.isArray(value.messages) ? value.messages : [];
        for (const m of incoming) {
          messages.push({
            from: m.from,
            messageId: m.id,
            type: m.type,
            text: m.text ? m.text.body : m.type === 'text' ? '' : `[${m.type}]`,
            name: nameByWaId[m.from],
          });
        }
      }
    }
  } catch (err) {
    // Malformed payload shape: no messages.
  }
  return messages;
}

async function processWhatsAppMessage(incoming, rawPayload) {
  const text =
    typeof incoming.text === 'string'
      ? incoming.text
      : incoming.type
        ? `[${incoming.type}]`
        : '';
  const sender = incoming.from || incoming.sender || '';
  const messageId = incoming.messageId || incoming.id || null;
  if (!sender) {
    logger.warn('webhook.no_sender', { messageId });
    if (messageId) store.markSeen(messageId, 'failed');
    return;
  }
  let result;
  try {
    result = await handleRun({ message: text, sender, messageId });
  } catch (err) {
    result = {
      outcome: 'failed',
      error: { code: 'run_error', message: err && err.message ? err.message : String(err) },
    };
  }
  if (messageId) store.markSeen(messageId, result.outcome || 'failed');

  // Honest failure notice: exactly one attempt, only when the run did
  // not complete, a send tool exists, and the recipient is the
  // verified sender of this message.
  if (result.outcome !== 'completed') {
    const sendTool = findWhatsAppSendTool();
    const recipientOk = /^\+?\d{7,15}$/.test(String(sender).replace(/[\s()-]/g, ''));
    if (sendTool && recipientOk) {
      try {
        const creds = credentialsByToolkit[sendTool.toolkit] || {};
        await sendTool.run(
          {
            to: sender,
            message:
              'Sorry — something went wrong while handling your message, so I could not complete it. Please try again later.',
          },
          creds
        );
        logger.info('webhook.failure_notice_sent', { messageId });
      } catch (err) {
        logger.error('webhook.failure_notice_failed', {
          error: err && err.message ? err.message : String(err),
        });
      }
    }
  }
}

// --- 404 + error middleware -------------------------------------------------
// One JSON error shape for everything: { error: { code, message } }.
// No stack traces, no absolute paths, no HTML.
app.use((req, res) => {
  jsonError(res, 404, 'not_found', 'Not found');
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (res.headersSent) return;
  const type = err && err.type ? String(err.type) : '';
  if (type === 'entity.parse.failed' || (err instanceof SyntaxError && err.status === 400)) {
    return jsonError(res, 400, 'invalid_json', 'Request body is not valid JSON');
  }
  if (type === 'entity.too.large') {
    return jsonError(res, 413, 'payload_too_large', 'Request body is too large');
  }
  const status =
    err && Number.isInteger(err.status) && err.status >= 400 && err.status < 600
      ? err.status
      : err && Number.isInteger(err.statusCode) && err.statusCode >= 400 && err.statusCode < 600
        ? err.statusCode
        : 500;
  logger.error('request.error', {
    path: req.path,
    error: err && err.message ? err.message : String(err),
  });
  return jsonError(
    res,
    status,
    status === 500 ? 'internal' : 'request_error',
    status === 500 ? 'Internal error' : 'Request failed'
  );
});

const port = process.env.PORT || config.port || 8080;
if (require.main === module) {
  app.listen(port, () => {
    const { ready, missingConfig } = readiness();
    logger.info('server.listening', {
      agent: config.name,
      port: Number(port),
      ready,
      missingConfig,
    });
    if (!ready) {
      logger.warn('server.not_ready', {
        message: `Agent is not ready — missing config: ${missingConfig.join(', ')}. Tool-executing endpoints will answer 503 until these are set.`,
      });
    }
  });
}

module.exports = app;
module.exports.whenIdle = whenIdle;
