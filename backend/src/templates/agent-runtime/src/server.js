// HTTP entry point for a generated agent. This file is part of the
// shared runtime base: the assembly step copies it verbatim into every
// generated project, alongside that agent's own agent.config.json,
// src/agent.js, src/credentials.js and src/tools/.
//
// Plain Express, no other moving parts: a health check, a small info
// route, POST /chat and POST /trigger, which hand the message (plus a
// structured trigger payload and the conversation history) to the
// workflow runner. When the project's tool registry carries the
// WhatsApp webhook-payload parser tool, POST /webhook/whatsapp exists
// too and runs the workflow once per incoming WhatsApp message, and
// GET /webhook/whatsapp answers Meta's verification handshake.
// POST /chat and POST /trigger require a Bearer token when the
// operator sets AGENT_AUTH_TOKEN; startup refuses to run with a
// partially configured toolkit (see credentialGaps below). All
// operational logging goes through ./logger (JSON lines, redacted).
// Everything agent-specific arrives through the requires below — this
// file holds no agent logic of its own.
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
const tools = require('./tools');
const { credentialsByToolkit, credentialGaps } = require('./credentials');
const agentModule = require('./agent');
const { getModel } = require('./model');
const { runWorkflow } = require('./runner');
const logger = require('./logger');

// Conversation history store (audit F7). Loaded defensively: if the
// store module is somehow missing, history degrades to a per-process
// in-memory map instead of taking the server down.
let store;
try {
  store = require('./store');
} catch (err) {
  const memory = new Map();
  store = {
    getHistory: (conversationId) => memory.get(conversationId) || [],
    appendTurn: (conversationId, role, content) => {
      const turns = memory.get(conversationId) || [];
      turns.push({ role, content });
      memory.set(conversationId, turns);
    },
  };
}

// The model is resolved once at startup: the operator's own key from
// .env, or null — in which case the agent runs talk-only (tools still
// execute, replies say plainly that no key is configured).
const model = getModel();

// Boot env validation: a PARTIALLY configured toolkit (some of its
// credential env vars set, some required ones missing) is an operator
// mistake that would otherwise surface as confusing per-step
// "credentials not configured" skips — refuse to start and name
// exactly what is missing. Fully-unset toolkits are fine (their tools
// simply report unconfigured), and a missing model key is fine too
// (talk-only mode, warned about at listen time below).
if (Array.isArray(credentialGaps) && credentialGaps.length) {
  for (const gap of credentialGaps) {
    logger.error('boot.credential_gap', {
      toolkit: gap.toolkit,
      missing: gap.missing,
      message:
        `Toolkit "${gap.toolkit}" is partially configured: missing env var(s) ` +
        `${gap.missing.join(', ')}. Set them, or unset the rest of that ` +
        `toolkit's credentials to run without it.`,
    });
    console.error(
      `Refusing to start: toolkit "${gap.toolkit}" is partially configured — missing env var(s): ${gap.missing.join(', ')}. Set them, or unset the rest of that toolkit's credentials to run without it.`
    );
  }
  process.exit(1);
}

// Find the WhatsApp webhook-payload parser tool in the generated
// registry, if this agent carries it. Defensive by design: any
// registry shape that does not yield a runnable parser simply means
// the webhook route does not exist for this agent.
function findWhatsAppParserTool() {
  const names = ['Read incoming messages', 'Read messages'];
  try {
    if (tools && typeof tools.getTool === 'function') {
      for (const name of names) {
        const tool = tools.getTool('whatsapp', name);
        if (tool && typeof tool.run === 'function') return tool;
      }
    }
  } catch (err) {
    // Fall through to the array scan below.
  }
  try {
    if (tools && Array.isArray(tools.tools)) {
      const exact = tools.tools.find(
        (t) =>
          t &&
          t.toolkit === 'whatsapp' &&
          names.includes(t.name) &&
          typeof t.run === 'function'
      );
      if (exact) return exact;
      const loose = tools.tools.find(
        (t) =>
          t &&
          t.toolkit === 'whatsapp' &&
          /read/i.test(t.name || '') &&
          /message/i.test(t.name || '') &&
          typeof t.run === 'function'
      );
      if (loose) return loose;
    }
  } catch (err) {
    // No usable registry: no webhook route.
  }
  return null;
}

const whatsappParser = findWhatsAppParserTool();

// Run the workflow for one conversation turn: load its history, run,
// then append both turns. History failures never fail the run — the
// store itself is non-fatal, and the guards here are a second belt.
async function handleRun({ message, payload, conversationId }) {
  let history = [];
  try {
    history = store.getHistory(conversationId) || [];
  } catch (err) {
    history = [];
  }
  const result = await runWorkflow({
    config,
    tools,
    credentialsByToolkit: credentialsByToolkit || {},
    agentModule,
    model,
    message,
    payload,
    history,
    conversationId,
  });
  try {
    if (message) store.appendTurn(conversationId, 'user', message);
  } catch (err) {
    // History is best-effort.
  }
  try {
    if (result && typeof result.reply === 'string' && result.reply) {
      store.appendTurn(conversationId, 'assistant', result.reply);
    }
  } catch (err) {
    // History is best-effort.
  }
  return result;
}

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

const app = express();
app.use(express.json());

// Endpoint auth: when the operator (or the Nexora deploy path) sets
// AGENT_AUTH_TOKEN, POST /chat and POST /trigger require it as a
// Bearer token, compared in constant time. /healthz and the info
// route stay open so health checks keep working. When the token is
// unset the endpoints stay open for standalone local use — and the
// boot log says so loudly (see the listen callback).
const AUTH_TOKEN = process.env.AGENT_AUTH_TOKEN || '';
function requireAuth(req, res, next) {
  if (!AUTH_TOKEN) return next();
  const header = req.get('authorization') || '';
  const presented = header.startsWith('Bearer ') ? header.slice(7) : '';
  const presentedBuf = Buffer.from(presented);
  const expectedBuf = Buffer.from(AUTH_TOKEN);
  const ok =
    presentedBuf.length === expectedBuf.length &&
    crypto.timingSafeEqual(presentedBuf, expectedBuf);
  if (!ok) {
    logger.warn('auth.failure', { path: req.path, method: req.method });
    return res.status(401).json({ error: 'Unauthorized' });
  }
  return next();
}

app.get('/healthz', (req, res) => {
  res.json({ ok: true, agent: config.name });
});

app.get('/', (req, res) => {
  res.json({
    name: config.name,
    description: config.description,
    triggers: config.triggers,
  });
});

app.post('/chat', requireAuth, async (req, res) => {
  const body = isPlainObject(req.body) ? req.body : {};
  const message = body.message;
  if (typeof message !== 'string' || !message.trim()) {
    return res
      .status(400)
      .json({ error: 'A string "message" is required in the request body' });
  }
  // Structured trigger payload: { message, sender: conversationId ||
  // 'chat' } by default, merged with any caller-supplied payload;
  // payload.message defaults to the chat message. This is what lets
  // {{incoming_message.sender}} resolve to the real sender.
  const suppliedPayload = isPlainObject(body.payload) ? body.payload : null;
  const conversationId =
    (typeof body.conversationId === 'string' && body.conversationId) ||
    (suppliedPayload &&
      typeof suppliedPayload.sender === 'string' &&
      suppliedPayload.sender) ||
    'chat';
  const payload = {
    message,
    sender: conversationId,
    ...(suppliedPayload || {}),
  };
  if (payload.message == null || payload.message === '') {
    payload.message = message;
  }
  try {
    const { reply, steps } = await handleRun({
      message,
      payload,
      conversationId,
    });
    return res.json({ reply, steps, conversationId });
  } catch (err) {
    logger.error('request.error', {
      path: '/chat',
      error: err && err.message ? err.message : String(err),
    });
    return res
      .status(500)
      .json({ error: err && err.message ? err.message : 'Internal error' });
  }
});

// Structured trigger endpoint: the request body IS the trigger
// payload ({ message, sender, ... }) and runs the workflow with it,
// for event-style triggers that are not plain chat messages.
app.post('/trigger', requireAuth, async (req, res) => {
  const body = isPlainObject(req.body) ? req.body : {};
  const payload = { ...body };
  const conversationId =
    (typeof payload.conversationId === 'string' && payload.conversationId) ||
    (typeof payload.sender === 'string' && payload.sender) ||
    'chat';
  delete payload.conversationId;
  const message =
    typeof payload.message === 'string' ? payload.message : '';
  payload.message = message;
  try {
    const { reply, steps } = await handleRun({
      message,
      payload,
      conversationId,
    });
    return res.json({ reply, steps, conversationId });
  } catch (err) {
    logger.error('request.error', {
      path: '/trigger',
      error: err && err.message ? err.message : String(err),
    });
    return res
      .status(500)
      .json({ error: err && err.message ? err.message : 'Internal error' });
  }
});

// WhatsApp webhook: only registered when this agent carries the
// parser tool. Meta posts the raw webhook payload; the parser turns
// it into messages and the workflow runs once per incoming message
// with payload { message: text, sender: from, name }.
if (whatsappParser) {
  // Meta webhook verification handshake: Meta calls GET with
  // hub.mode=subscribe, hub.verify_token and hub.challenge; the
  // challenge is echoed back as plain text ONLY when the token
  // matches the operator's WHATSAPP_VERIFY_TOKEN. When that env var
  // is unset the route refuses (403) — a challenge is never echoed
  // unverified.
  app.get('/webhook/whatsapp', (req, res) => {
    const expected = process.env.WHATSAPP_VERIFY_TOKEN || '';
    if (!expected) {
      logger.warn('webhook.verify_unconfigured', {
        message:
          'WhatsApp webhook verification requested but WHATSAPP_VERIFY_TOKEN is not set — refusing. Set it to the verify token configured in the Meta app dashboard.',
      });
      return res.status(403).send('Forbidden');
    }
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];
    if (mode === 'subscribe' && token === expected) {
      logger.info('webhook.verified', { toolkit: 'whatsapp' });
      return res
        .status(200)
        .type('text/plain')
        .send(challenge == null ? '' : String(challenge));
    }
    logger.warn('webhook.verify_failed', { mode: mode || null });
    return res.status(403).send('Forbidden');
  });

  app.post('/webhook/whatsapp', async (req, res) => {
    const rawPayload = isPlainObject(req.body) ? req.body : {};
    let parsed;
    try {
      let parserInput = { payload: rawPayload };
      if (
        whatsappParser.input &&
        typeof whatsappParser.input.parse === 'function'
      ) {
        try {
          parserInput = whatsappParser.input.parse(parserInput);
        } catch (err) {
          // Keep the raw input: the parser itself is defensive about
          // malformed payloads, and a 200 keeps Meta from retrying.
          parserInput = { payload: rawPayload };
        }
      }
      const parserCreds =
        (credentialsByToolkit && credentialsByToolkit.whatsapp) || {};
      parsed = await whatsappParser.run(parserCreds, parserInput);
    } catch (err) {
      logger.error('webhook.parse_error', {
        error: err && err.message ? err.message : String(err),
      });
      return res.json({
        ok: false,
        error: err && err.message ? err.message : 'Webhook parse failed',
        results: [],
      });
    }
    const messages =
      parsed && Array.isArray(parsed.messages) ? parsed.messages : [];

    // Sender display names live on the webhook's contacts, not in the
    // parser output: index them by wa_id when present.
    const nameByWaId = {};
    try {
      const entries = Array.isArray(rawPayload.entry) ? rawPayload.entry : [];
      for (const entry of entries) {
        const changes = Array.isArray(entry.changes) ? entry.changes : [];
        for (const change of changes) {
          const contacts =
            change && change.value && Array.isArray(change.value.contacts)
              ? change.value.contacts
              : [];
          for (const contact of contacts) {
            if (contact && contact.wa_id && contact.profile && contact.profile.name) {
              nameByWaId[contact.wa_id] = contact.profile.name;
            }
          }
        }
      }
    } catch (err) {
      // Names are optional colour; never fail the webhook over them.
    }

    const results = [];
    for (const incoming of messages) {
      const text =
        typeof incoming.text === 'string'
          ? incoming.text
          : incoming.type
            ? `[${incoming.type}]`
            : '';
      const sender = incoming.from || incoming.sender || '';
      const name = incoming.name || nameByWaId[sender] || undefined;
      const payload = { message: text, sender, name };
      const conversationId = sender || 'chat';
      try {
        const { reply, steps } = await handleRun({
          message: text,
          payload,
          conversationId,
        });
        results.push({ sender, reply, steps });
      } catch (err) {
        logger.error('webhook.run_error', {
          error: err && err.message ? err.message : String(err),
        });
        results.push({
          sender,
          error: err && err.message ? err.message : 'Run failed',
        });
      }
    }
    return res.json({ ok: true, results });
  });
}

const port = process.env.PORT || config.port || 8080;
app.listen(port, () => {
  logger.info('server.listening', { agent: config.name, port: Number(port) });
  if (!AUTH_TOKEN) {
    logger.warn('auth.disabled', {
      message:
        'WARNING: AGENT_AUTH_TOKEN is not set — POST /chat and POST /trigger are OPEN to anyone who can reach this server. Set AGENT_AUTH_TOKEN in the environment (or .env) to require a Bearer token.',
    });
  }
  if (!model) {
    logger.warn('model.talk_only', {
      message:
        'No model key configured (set GEMINI_API_KEY in .env) — running in talk-only mode.',
    });
  }
});
