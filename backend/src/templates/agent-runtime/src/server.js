// HTTP entry point for a generated agent. This file is part of the
// shared runtime base: the assembly step copies it verbatim into every
// generated project, alongside that agent's own agent.config.json,
// src/agent.js, src/credentials.js and src/tools/.
//
// Plain Express, no other moving parts: a health check, a small info
// route, and POST /chat, which hands the message to the workflow
// runner. Everything agent-specific arrives through the requires below
// — this file holds no agent logic of its own.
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

const express = require('express');
const config = require('../agent.config.json');
const tools = require('./tools');
const { credentialsByToolkit } = require('./credentials');
const agentModule = require('./agent');
const { getModel } = require('./model');
const { runWorkflow } = require('./runner');

// The model is resolved once at startup: the operator's own key from
// .env, or null — in which case the agent runs talk-only (tools still
// execute, replies say plainly that no key is configured).
const model = getModel();

const app = express();
app.use(express.json());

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

app.post('/chat', async (req, res) => {
  const message = req.body && req.body.message;
  if (typeof message !== 'string' || !message.trim()) {
    return res
      .status(400)
      .json({ error: 'A string "message" is required in the request body' });
  }
  try {
    const { reply, steps } = await runWorkflow({
      config,
      tools,
      credentialsByToolkit: credentialsByToolkit || {},
      agentModule,
      model,
      message,
    });
    return res.json({ reply, steps });
  } catch (err) {
    return res
      .status(500)
      .json({ error: err && err.message ? err.message : 'Internal error' });
  }
});

const port = process.env.PORT || config.port || 8080;
app.listen(port, () => {
  console.log(`${config.name} listening on port ${port}`);
  if (!model) {
    console.log(
      'Warning: no model key configured (set GEMINI_API_KEY in .env) — running in talk-only mode.'
    );
  }
});
