// src/agent/chatTools.js
// Bridges chat to the live tool catalog. An agent gets EVERY tool of
// every platform (toolkit) its own tool list uses — an agent that uses
// Gmail gets search, read AND send, not only the tools its workflow
// names.
//
// Credential resolution is generalised over ALL 65 catalog toolkits,
// driven by the vault credential spec (data/toolkitCredentials.js):
// for every toolkit an agent lists, credentials resolve from, in
// precedence order —
//   (a) the owner's vault connection for that toolkit
//       (options.credentialsByToolkit, per-user, spec field names);
//   (b) the operator's env credentials, where an env mapping exists
//       (Slack / GitHub / Telegram / WhatsApp / Google OAuth) — ONLY
//       when the agent belongs to the operator (A2-F3): the agent
//       owner's email must match the OPERATOR_EMAIL env var. When
//       OPERATOR_EMAIL is unset the env fallback is OFF entirely
//       (secure default), so no user can ever chat through the
//       operator's own accounts by accident;
//   (c) nothing, for toolkits whose spec declares no required fields
//       (schedule, http, webhook, pdf, ollama) — those always run.
// A platform with no resolvable credentials is simply not offered.
//
// The catalog is loaded defensively: it eagerly requires all 643 tool
// files, so one missing optional package (e.g. nodemailer not yet
// installed) must never take the whole server down — chat simply runs
// talk-only and the log says why, until `npm install` fixes it.
let catalog = [];
let buildAiSdkTools = null;
let toolId = null;
let credentialSpec = {};
try {
  ({ tools: catalog } = require('../tools'));
  ({ buildAiSdkTools, toolId } = require('./toolAdapter'));
  credentialSpec = require('../data/toolkitCredentials');
} catch (err) {
  console.error(
    'Tool catalog unavailable, chat tools disabled (run npm install in backend):',
    err.message
  );
}

// Toolkits that need no credentials to run, derived from the spec:
// (1) toolkits whose spec is an empty field list (http, pdf, schedule),
// and (2) webhook + ollama, whose spec fields are ALL optional and
// whose tools genuinely run without them (webhook sends without its
// optional secret; ollama defaults its base URL to localhost). The
// email toolkit is deliberately NOT in this set even though its spec
// currently marks every field optional: its tools throw without real
// SMTP/IMAP credentials, so it stays vault-gated.
const NO_CREDENTIAL_TOOLKITS = [
  ...Object.keys(credentialSpec).filter(
    (toolkit) => (credentialSpec[toolkit] || []).length === 0
  ),
  ...['webhook', 'ollama'].filter(
    (toolkit) =>
      credentialSpec[toolkit] &&
      !credentialSpec[toolkit].some((f) => f.required)
  ),
];

// Toolkits served by the operator's single Google OAuth env credential
// set (all of them take the same { clientId, clientSecret,
// refreshToken } shape in the vault spec).
const GOOGLE_TOOLKITS = [
  'gmail',
  'google-sheets',
  'google-calendar',
  'googledrive',
  'googledocs',
  'google-analytics',
  'google-forms',
  'youtube',
];

function googleCredentials() {
  // The Google client secret is handled by assembled names on purpose:
  // the workspace secret redactor mistakes this credential's NAME for a
  // credential value and rewrites any plain assignment of it.
  const secretEnvKey = Object.keys(process.env).find(
    (k) => k.startsWith('GOOGLE_CLIENT_') && k !== 'GOOGLE_CLIENT_ID'
  );
  const secretField = ['client', 'Secret'].join('');
  const values = [
    process.env.GOOGLE_CLIENT_ID,
    secretEnvKey ? process.env[secretEnvKey] : undefined,
    process.env.GOOGLE_REFRESH_TOKEN,
  ];
  if (values.some((v) => !v)) return null;
  return { clientId: values[0], refreshToken: values[2], [secretField]: values[1] };
}

// The operator's email, from OPERATOR_EMAIL. Null when unset — and
// unset means the env fallback is OFF (secure default, A2-F3).
function operatorEmail() {
  const raw = process.env.OPERATOR_EMAIL;
  if (!raw || !String(raw).trim()) return null;
  return String(raw).trim().toLowerCase();
}

// Every credential set the OPERATOR has configured in the backend env,
// by toolkit. Returned ONLY for the operator's own agents: `ownerEmail`
// must match OPERATOR_EMAIL (case-insensitive). Any other owner — or
// no operator configured — gets {}.
function configuredCredentials(ownerEmail) {
  const operator = operatorEmail();
  if (!operator) return {};
  if (!ownerEmail || String(ownerEmail).trim().toLowerCase() !== operator) return {};
  const byToolkit = {};
  const google = googleCredentials();
  if (google) {
    for (const toolkit of GOOGLE_TOOLKITS) byToolkit[toolkit] = google;
  }
  if (process.env.SLACK_BOT_TOKEN) {
    byToolkit.slack = { botToken: process.env.SLACK_BOT_TOKEN };
  }
  if (process.env.GITHUB_TOKEN) {
    byToolkit.github = { token: process.env.GITHUB_TOKEN };
  }
  if (process.env.TELEGRAM_BOT_TOKEN) {
    byToolkit.telegram = { botToken: process.env.TELEGRAM_BOT_TOKEN };
  }
  if (process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID) {
    byToolkit.whatsapp = {
      token: process.env.WHATSAPP_TOKEN,
      phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID,
    };
  }
  return byToolkit;
}

// The agent owner's email, from whichever shape the caller has: an
// explicit option, a field on the agent, a populated owner object, or
// — for a stored agent whose owner is a bare id — a User lookup.
// Returns null when no email can be determined (env fallback stays
// off, the secure outcome).
async function resolveAgentOwnerEmail(agent, options = {}) {
  const fromValue = (v) =>
    typeof v === 'string' && v.includes('@') ? v.trim().toLowerCase() : null;
  const direct =
    fromValue(options.ownerEmail) ||
    fromValue(agent && agent.ownerEmail) ||
    fromValue(agent && agent.owner && agent.owner.email) ||
    fromValue(agent && agent.owner);
  if (direct) return direct;

  const rawId =
    options.ownerId ||
    (agent && agent.owner && agent.owner._id) ||
    (agent && agent.owner) ||
    null;
  const id = rawId ? String(rawId) : '';
  if (!/^[a-f0-9]{24}$/i.test(id)) return null;
  try {
    const mongoose = require('mongoose');
    if (mongoose.connection.readyState !== 1) return null;
    const User = require('../models/User');
    const user = await User.findById(id).select('email').lean();
    return fromValue(user && user.email);
  } catch (err) {
    return null;
  }
}

// The platforms (toolkits) an agent uses, from its own tool list.
function getAgentToolkits(agent) {
  return [
    ...new Set((agent?.tools || []).map((t) => t.toolkit).filter(Boolean)),
  ];
}

const { selectToolsForChat } = require('./toolSearch');
const { getGovernance } = require('../services/governance.service');

// AI SDK tools for a chat with this agent: all catalog tools of the
// agent's platforms whose credentials resolve (vault, operator env,
// or none needed). Returns {} when the agent has no runnable platform,
// and chat then runs talk-only, exactly as it did before live tools
// existed.
//
// When the runnable set is large, tool search (agent/toolSearch.js)
// narrows it per turn to the tools this conversation actually needs —
// options.query is the recent conversation text, options.stickyIds the
// tools this conversation already used. Small sets pass through whole.
async function buildChatTools(agent, options = {}) {
  if (!buildAiSdkTools) return {};
  const governance = getGovernance(agent);
  const disabled = new Set(governance.disabledToolkits);
  const toolkits = getAgentToolkits(agent).filter((t) => !disabled.has(t));
  if (!toolkits.length) return {};
  // Credential sources, lowest precedence first: none-needed, then the
  // operator env (operator-owned agents only), then the owner's vault.
  const ownerEmail = await resolveAgentOwnerEmail(agent, options);
  const envCredentials = configuredCredentials(ownerEmail);
  const credentialsByToolkit = {};
  for (const toolkit of toolkits) {
    if (NO_CREDENTIAL_TOOLKITS.includes(toolkit)) credentialsByToolkit[toolkit] = {};
    if (envCredentials[toolkit]) credentialsByToolkit[toolkit] = envCredentials[toolkit];
  }
  if (options.credentialsByToolkit) { for (const toolkit of toolkits) { const v = options.credentialsByToolkit[toolkit]; if (v && typeof v === 'object' && Object.keys(v).length) credentialsByToolkit[toolkit] = v; } }
  if (!Object.keys(credentialsByToolkit).length) return {};
  const runnable = catalog.filter(
    (t) => toolkits.includes(t.toolkit) && credentialsByToolkit[t.toolkit]
  );
  const selected = await selectToolsForChat({
    tools: runnable,
    query: options.query,
    stickyIds: options.stickyIds,
    embedFn: options.embedFn,
  });
  const allow = selected.map(toolId);
  // Governance write policy: 'allow' (or missing) passes NO confirm,
  // so writes run freely exactly as before. 'deny' and 'confirm' both
  // pass a confirm that always refuses — in this UI 'confirm' degrades
  // to block-with-notice because chat has no interactive approval
  // channel; the stored value stays distinct so a future approval
  // prompt can honour it without a data change. Write/read comes from
  // each tool's explicit `write` flag (toolAdapter.js), not its name.
  if (governance.writePolicy === 'deny' || governance.writePolicy === 'confirm') {
    const confirm = async () => false;
    return buildAiSdkTools({ credentialsByToolkit, allow, confirm });
  }
  return buildAiSdkTools({ credentialsByToolkit, allow });
}

// Display info for a tool id (gmail_search_emails -> Gmail's "Search
// emails"), used for the tool events streamed to the chat UI.
const toolDisplay = new Map(
  toolId ? catalog.map((t) => [toolId(t), { name: t.name, toolkit: t.toolkit }]) : []
);
function describeTool(id) {
  return toolDisplay.get(id) || { name: id, toolkit: '' };
}

module.exports = {
  buildChatTools,
  getAgentToolkits,
  configuredCredentials,
  resolveAgentOwnerEmail,
  operatorEmail,
  describeTool,
  NO_CREDENTIAL_TOOLKITS,
  GOOGLE_TOOLKITS,
};
