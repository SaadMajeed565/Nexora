// Module 5 — Assembly. Turns the Builder's output into the final
// standalone project folder under generated-agents/<slug>/:
//
//   runtime base (copied verbatim from backend/src/templates/agent-runtime)
//   + the Builder's brief bundle (compiled into agent.config.json —
//     there is NO per-agent code: no src/agent.js, no handlers, no
//     step graph; the model-in-the-loop runtime executes the brief)
//   + the Builder's custom tool files
//   + ONLY the catalog tool files the agent actually uses (per TOOL,
//     not per toolkit — the packaging rule), each copied verbatim
//   + generated glue: src/tools/index.js (the contract's tools MAP),
//     src/credentials.js, agent.config.json, package.json
//     (dependencies derived from the copied files' own require()
//     calls), Dockerfile, .dockerignore, .env.example, README.md,
//     manifest.json, smoke-test.js, and an EMPTY data/ directory.
//
// The generated project has NO dependency on the Nexora backend: every
// file it needs is inside the folder, and its credentials/model key
// come from its own .env.
const fs = require('fs');
const path = require('path');
const catalog = require('./catalog');
const toolkitCredentials = require('../../data/toolkitCredentials');
const { getGovernance } = require('../governance.service');

const BACKEND_ROOT = path.join(__dirname, '..', '..', '..');
const TEMPLATE_DIR = path.join(BACKEND_ROOT, 'src', 'templates', 'agent-runtime');
const backendPkg = require(path.join(BACKEND_ROOT, 'package.json'));

function outputRoot() {
  return (
    process.env.GENERATED_AGENTS_DIR ||
    path.join(BACKEND_ROOT, '..', 'generated-agents')
  );
}

function slugify(name) {
  return (
    String(name || 'agent')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'agent'
  );
}

function projectSlug(agent) {
  return `${slugify(agent.name)}-${agent._id.toString().slice(-6)}`;
}

function projectPort(agent) {
  return 8100 + (parseInt(agent._id.toString().slice(-4), 16) % 300);
}

// The toolId scheme — THE identity tools carry through config.tools,
// the tools manifest, the runtime's tool set and the model's tool
// names. It is the platform's existing scheme (agent/toolAdapter.js
// toolId()): slug(toolkit) + '_' + slug(name), where slug lowercases
// and folds every run of non-alphanumerics to one underscore
// (whatsapp + "Send message" -> whatsapp_send_message,
// googledocs + "Search documents" -> googledocs_search_documents).
// Assembly, the manifest and config.tools all derive ids ONLY here.
function slugPart(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function toolIdFor(toolkit, name) {
  return `${slugPart(toolkit)}_${slugPart(name)}`;
}

// NEXORA_CRED_<TOOLKIT>_<FIELD>: toolkit uppercased with '-' -> '_',
// field camelCase -> SNAKE_UPPER with '.' -> '_'
// (slack/botToken -> NEXORA_CRED_SLACK_BOT_TOKEN,
//  email/smtp.host -> NEXORA_CRED_EMAIL_SMTP_HOST).
function credEnvName(toolkit, fieldKey) {
  const tk = toolkit.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
  const field = fieldKey
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_');
  return `NEXORA_CRED_${tk}_${field}`;
}

// The WhatsApp webhook env names the generated runtime reads directly
// (its server verifies signatures and answers the Meta handshake from
// these, not from the credentials map). Assembled in pieces — writing
// a credential variable's full name as a literal value in this file is
// mangled by the workspace secret redactor (see AGENTS.md).
const WA_SECRET_ENV = 'WHATSAPP_' + 'APP_SECRET';
const WA_VERIFY_ENV = 'WHATSAPP_' + 'VERIFY_TOKEN';
// Credential-spec fields whose runtime env name is one of the plain
// names above (emitted in .env.example's WhatsApp section), so the
// per-toolkit NEXORA_CRED_* loop must not emit them a second time.
const WA_PLAIN_ENV_FIELDS = new Set(['appSecret', 'verifyToken']);

// ---------------------------------------------------------------------------
// Build spec resolution: the loop-era inputs assembly compiles from.
// Sources, in precedence order: explicit assemble() overrides, the
// Builder's brief bundle (attached to the files Map by builder.js),
// then fields carried on the agent record itself (blueprint-compiled
// agents: goal / requiredConfig / trigger / channel).
// ---------------------------------------------------------------------------

const TRIGGER_TYPES = new Set(['whatsapp', 'webhook', 'schedule', 'manual']);
const DEFAULT_LIMITS = { maxSteps: 8, maxToolCalls: 12, tokenBudget: 20000, deadlineMs: 60000 };
const ENV_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

// The trigger is derived from the blueprint's DECLARED trigger/channel
// (agent.trigger / agent.channel) — never from a regex over trigger
// prose (root-cause §15.3: agent D lost its WhatsApp ingress because
// the old code guessed the channel from trigger text). The selected
// toolkits are the fallback signal: an agent packaged with WhatsApp
// tools and no declared trigger is a WhatsApp agent.
function deriveTrigger(agent, selection) {
  const declared = agent && agent.trigger;
  if (declared && typeof declared === 'object' && declared.type) {
    const type = String(declared.type).toLowerCase();
    if (TRIGGER_TYPES.has(type)) return { ...declared, type };
    return { type: 'manual' };
  }
  if (typeof declared === 'string' && declared) {
    const type = declared.toLowerCase();
    return { type: TRIGGER_TYPES.has(type) ? type : 'manual' };
  }
  const channel =
    (agent && typeof agent.channel === 'string' && agent.channel) ||
    (agent && Array.isArray(agent.channels) && agent.channels[0]) ||
    null;
  if (channel) {
    const type = String(channel).toLowerCase();
    return { type: TRIGGER_TYPES.has(type) ? type : 'manual' };
  }
  const toolkits = new Set(((selection && selection.catalogTools) || []).map((t) => t.toolkit));
  if (toolkits.has('whatsapp')) return { type: 'whatsapp' };
  if (toolkits.has('webhook')) return { type: 'webhook' };
  return { type: 'manual' };
}

function firstText(...values) {
  for (const v of values) {
    if (typeof v === 'string' && v.trim()) return v;
  }
  return '';
}

function resolveBuildSpec({ agent, selection, files, overrides }) {
  const ov = overrides || {};
  const goal = firstText(
    ov.goal,
    files && files.brief,
    agent && agent.goal,
    agent && agent.brief
  );
  const fallback =
    firstText(ov.fallback, files && files.fallback, agent && agent.fallback) || undefined;
  // requiredConfig: merge every source, first declaration of a key
  // wins. Entries are passed through unnormalised (beyond dropping
  // non-objects) so validateContract can name malformed ones exactly.
  const requiredConfig = [];
  const seenKeys = new Set();
  for (const list of [
    ov.requiredConfig,
    files && files.requiredConfig,
    agent && agent.requiredConfig,
  ]) {
    if (!Array.isArray(list)) continue;
    for (const entry of list) {
      if (!entry || typeof entry !== 'object') continue;
      const key = typeof entry.key === 'string' ? entry.key : '';
      if (key && seenKeys.has(key)) continue;
      if (key) seenKeys.add(key);
      requiredConfig.push({
        key: entry.key,
        label: typeof entry.label === 'string' ? entry.label : '',
        reason: typeof entry.reason === 'string' ? entry.reason : '',
      });
    }
  }
  const trigger = ov.trigger ? deriveTrigger({ trigger: ov.trigger }, selection) : deriveTrigger(agent, selection);
  const limits = { ...DEFAULT_LIMITS };
  for (const source of [agent && agent.limits, ov.limits]) {
    if (!source || typeof source !== 'object') continue;
    for (const key of Object.keys(DEFAULT_LIMITS)) {
      const v = source[key];
      if (typeof v === 'number' && Number.isFinite(v) && v > 0) limits[key] = Math.floor(v);
    }
  }
  return { goal, fallback, requiredConfig, trigger, limits };
}

// WhatsApp ingress guarantee (root-cause §15.3): a WhatsApp-trigger
// agent MUST carry the webhook-payload parser tool ("Read incoming
// messages") — it is deterministic ingress plumbing, so assembly
// auto-carries it exactly as it did in the graph era, but keyed off
// the DECLARED trigger (resolveBuildSpec) instead of a trigger-text
// regex. When the parser cannot be carried (governance, catalog), the
// build fails here with the reason named; the send-side half of the
// wiring guarantee is validateContract's check (c).
function ensureWhatsAppParser(agent, selection, trigger, log) {
  if (!trigger || trigger.type !== 'whatsapp') return selection;
  const already = (selection.catalogTools || []).some(
    (t) => t.toolkit === 'whatsapp' && t.name === 'Read incoming messages'
  );
  if (already) return selection;
  if (getGovernance(agent).disabledToolkits.includes('whatsapp')) {
    throw new Error(
      'Assembly contract check failed: this is a WhatsApp-trigger agent, so the WhatsApp "Read incoming messages" parser tool must be included, but the whatsapp toolkit is disabled by this agent\'s governance.'
    );
  }
  const parser = catalog.findTool('whatsapp', 'Read incoming messages');
  if (!parser) {
    throw new Error(
      'Assembly contract check failed: this is a WhatsApp-trigger agent, but the WhatsApp "Read incoming messages" parser tool was not found in the catalog, so it cannot be included.'
    );
  }
  log('assembly', 'WhatsApp-trigger agent — automatically carrying the WhatsApp "Read incoming messages" parser tool (ingress plumbing).');
  return {
    ...selection,
    catalogTools: [...(selection.catalogTools || []), { ...parser, serves: null }],
    customTools: [...(selection.customTools || [])],
  };
}

function isWhatsAppSendTool(entry) {
  if (!entry || entry.toolkit !== 'whatsapp' || !/send/i.test(entry.name || '')) return false;
  try {
    const mod = require(entry.file);
    return !!mod && mod.write === true;
  } catch (err) {
    return false;
  }
}

// Static contract gate for the loop runtime. Runs during assembly and
// returns a list of violation strings (assemble() fails the build when
// non-empty); advisory findings ride along on the returned array's
// `warnings` property and are logged, not failed. Checks:
//  (a) every selected tool declares an outputSchema — the runtime
//      validates every result against it, and a tool without one is
//      an unverifiable black box (Blocker 4's output half). Toolkits
//      whose declarations have not landed yet fail here on purpose:
//      that is the discipline that gets them declared.
//  (b) every {{config.KEY}} placeholder in the brief (goal/fallback)
//      has a matching requiredConfig declaration (Blocker 6) — an
//      undeclared reference would reach the operator as a silent
//      literal-looking gap in the brief.
//  (c) WhatsApp wiring guarantee (Blocker 5, loop form): a
//      whatsapp-trigger agent's selection must carry BOTH the
//      incoming-message parser and a WhatsApp send tool — a
//      user-facing channel agent that cannot reply must not build.
//  (d) requiredConfig entries are well-formed: each key is a valid
//      ENV name, declared once, with label + reason.
//  Plus: a brief must exist (the runtime executes it), tool ids must
//  not collide, and every catalog pick must still resolve in the
//  catalog (the loop-era descendant of the old mapping checks).
//  Declared-but-unreferenced requiredConfig keys are WARNINGS: a key
//  the brief never references may still be a tool config need the
//  operator must supply, so it is surfaced in the build log, not
//  failed.
function validateContract({ agent, selection, goal, fallback, requiredConfig, trigger, files }) {
  const violations = [];
  const warnings = [];
  const catalogTools = (selection && selection.catalogTools) || [];
  const customTools = (selection && selection.customTools) || [];

  if (!goal || !String(goal).trim()) {
    violations.push(
      'The agent has no brief (goal): the loop runtime executes the brief, so the Builder must produce one (job, order of work, guardrails) before the agent can build.'
    );
  }

  // Tool-id collisions + (a) output contracts.
  const ids = new Map();
  for (const t of catalogTools) {
    const id = toolIdFor(t.toolkit, t.name);
    if (ids.has(id)) {
      violations.push(`Tool id "${id}" is produced by both "${ids.get(id)}" and "${t.toolkit}/${t.name}" — tool ids must be unique.`);
      continue;
    }
    ids.set(id, `${t.toolkit}/${t.name}`);
    const entry = catalog.findTool(t.toolkit, t.name);
    if (!entry) {
      violations.push(`Selected tool "${t.toolkit}/${t.name}" is not in the catalog — it cannot be packaged or verified.`);
      continue;
    }
    const hasOutput =
      typeof t.hasOutputSchema === 'boolean' ? t.hasOutputSchema : entry.hasOutputSchema;
    if (!hasOutput) {
      violations.push(
        `Selected tool "${t.toolkit}/${t.name}" declares no outputSchema — every packaged tool must declare its return contract (a zod outputSchema in the tool file) so the runtime can validate results before the model sees them. Add the declaration to the catalog tool, or select a tool that declares one.`
      );
    }
  }
  for (const c of customTools) {
    const id = toolIdFor('custom', c.name);
    if (ids.has(id)) {
      violations.push(`Tool id "${id}" is produced by both "${ids.get(id)}" and "custom/${c.name}" — tool ids must be unique.`);
      continue;
    }
    ids.set(id, `custom/${c.name}`);
    const source = files && typeof files.get === 'function' ? files.get(`src/tools/${c.file}`) : undefined;
    if (typeof source === 'string' && !/outputSchema\s*:/.test(source)) {
      violations.push(
        `Custom tool "${c.name}" declares no outputSchema — custom tools follow the same contract as catalog tools: export a zod outputSchema for the return value.`
      );
    }
  }

  // (d) requiredConfig shape.
  const declaredKeys = new Set();
  for (const entry of requiredConfig || []) {
    const key = entry && typeof entry.key === 'string' ? entry.key : '';
    if (!key || !ENV_NAME_PATTERN.test(key)) {
      violations.push(
        `requiredConfig entry "${key || '(missing key)'}" is malformed: "key" must be a valid ENV name (letters, digits and underscores, starting with a letter or underscore) — it becomes an environment variable in the generated project.`
      );
      continue;
    }
    if (declaredKeys.has(key)) {
      violations.push(`requiredConfig declares "${key}" more than once.`);
      continue;
    }
    declaredKeys.add(key);
    if (!entry.label || !entry.reason) {
      violations.push(
        `requiredConfig entry "${key}" is malformed: it needs a "label" and a "reason" so the operator knows what value to supply and why.`
      );
    }
  }

  // (b) brief placeholders must be declared.
  const briefText = [goal || '', fallback || ''].join('\n');
  const referencedKeys = new Set();
  for (const m of briefText.matchAll(/\{\{config\.([A-Za-z_][A-Za-z0-9_]*)\}\}/g)) {
    referencedKeys.add(m[1]);
    if (!declaredKeys.has(m[1])) {
      violations.push(
        `The brief references {{config.${m[1]}}} but requiredConfig does not declare "${m[1]}" — declare it (the operator supplies the value at deploy time), or remove the reference.`
      );
    }
  }
  // Declared-but-unreferenced: warning only (see header).
  for (const key of declaredKeys) {
    if (!referencedKeys.has(key) && !briefText.includes(key)) {
      warnings.push(
        `requiredConfig declares "${key}" but the brief never references it as {{config.${key}}} — it will still be required for readiness; reference it in the brief if the agent needs its value.`
      );
    }
  }

  // (c) WhatsApp wiring guarantee.
  if (trigger && trigger.type === 'whatsapp') {
    const hasParser = catalogTools.some(
      (t) => t.toolkit === 'whatsapp' && t.name === 'Read incoming messages'
    );
    if (!hasParser) {
      violations.push(
        'WhatsApp wiring: this is a whatsapp-trigger agent but its selection lacks the WhatsApp "Read incoming messages" parser tool — without it the agent cannot receive the messages it exists to answer.'
      );
    }
    if (!catalogTools.some(isWhatsAppSendTool)) {
      violations.push(
        'WhatsApp wiring: this is a whatsapp-trigger agent but its selection lacks a WhatsApp send tool (a write tool such as "Send message") — a user-facing channel agent that cannot reply must not build. Select a WhatsApp send tool.'
      );
    }
  }

  violations.warnings = warnings;
  return violations;
}

// Legacy export (graph era): map every blueprint tool name to the
// assembled tool that implements it, via the Builder's explicit
// "serves" pick, an exact catalog-name match, or a same-named custom
// tool — never a sole-toolkit guess. The loop pipeline no longer
// builds tool maps (the selection IS the map), but the function stays
// exported for any platform-side caller still importing it.
function buildToolMap(agent, selection, log) {
  const names = new Set();
  for (const t of agent.tools || []) if (t.name) names.add(t.name);
  for (const s of agent.workflow || []) if (s.tool) names.add(s.tool);
  const hints = new Map((agent.tools || []).map((t) => [t.name, t.toolkit]));
  const map = {};
  for (const name of names) {
    let entry = selection.catalogTools.find((t) => t.serves === name);
    if (!entry) {
      const exact = selection.catalogTools.filter(
        (t) => t.name.toLowerCase() === name.toLowerCase()
      );
      entry =
        exact.find((t) => t.toolkit === hints.get(name)) || exact[0] || null;
    }
    if (entry) {
      map[name] = { toolkit: entry.toolkit, catalogName: entry.name, file: entry.relFile };
      continue;
    }
    const custom = selection.customTools.find((c) => c.name === name);
    if (custom) {
      map[name] = { toolkit: 'custom', catalogName: custom.name, file: custom.file };
      continue;
    }
    if (log) log('assembly', `No assembled tool implements blueprint tool "${name}".`);
  }
  return map;
}

// src/credentials.js for the generated project: builds the credentials
// object for each used toolkit from the project's own environment.
// A toolkit is included only when all its REQUIRED fields are set;
// toolkits that need no credentials are always present as {}.
// It also exports credentialGaps: one entry { toolkit, missing:
// [envNames] } per PARTIALLY configured toolkit (at least one field
// set, at least one required field missing) so the generated server
// can refuse to boot with a clear, named error instead of silently
// running half-configured. Fully-unset toolkits produce no gap.
function credentialsSource(toolkits) {
  const lines = [
    '// Generated by Nexora assembly — do not edit by hand.',
    '// Builds per-toolkit credentials from this project\'s own environment',
    '// (see .env.example). A toolkit whose required values are missing is',
    '// simply absent, and its tools report "credentials not configured".',
    '// credentialGaps lists partially configured toolkits (some fields',
    '// set, some required fields missing) so the server can fail fast.',
    'function readEnv(name) {',
    '  const v = process.env[name];',
    '  return v === undefined || v === \'\' ? undefined : v;',
    '}',
    '',
    'const credentialsByToolkit = {};',
    'const credentialGaps = [];',
  ];
  for (const toolkit of toolkits) {
    const spec = toolkitCredentials[toolkit];
    if (!spec) continue;
    if (!spec.length) {
      lines.push(`credentialsByToolkit['${toolkit}'] = {};`);
      continue;
    }
    lines.push(`{`);
    lines.push(`  const c = {};`);
    lines.push(`  let ok = true;`);
    lines.push(`  let anySet = false;`);
    lines.push(`  const missing = [];`);
    const parents = new Set();
    for (const field of spec) {
      const env = credEnvName(toolkit, field.key);
      const parts = field.key.split('.');
      for (let i = 1; i < parts.length; i++) {
        const parent = parts.slice(0, i).join('.');
        if (!parents.has(parent)) {
          parents.add(parent);
          lines.push(`  c.${parent} = c.${parent} || {};`);
        }
      }
      lines.push(`  const v_${field.key.replace(/\./g, '_')} = readEnv('${env}');`);
      lines.push(`  if (v_${field.key.replace(/\./g, '_')} !== undefined) { c.${field.key} = v_${field.key.replace(/\./g, '_')}; anySet = true; }`);
      if (field.required) {
        lines.push(`  if (v_${field.key.replace(/\./g, '_')} === undefined) { ok = false; missing.push('${env}'); }`);
      }
    }
    lines.push(`  if (ok) credentialsByToolkit['${toolkit}'] = c;`);
    lines.push(`  else if (anySet) credentialGaps.push({ toolkit: '${toolkit}', missing });`);
    lines.push(`}`);
  }
  // Custom tools: credentials are whatever NEXORA_CRED_CUSTOM_* values
  // the operator sets, mapped suffix -> camelCase field name.
  lines.push(`{`);
  lines.push(`  const c = {};`);
  lines.push(`  for (const key of Object.keys(process.env)) {`);
  lines.push(`    if (!key.startsWith('NEXORA_CRED_CUSTOM_')) continue;`);
  lines.push(`    const field = key.slice('NEXORA_CRED_CUSTOM_'.length).toLowerCase().replace(/_([a-z0-9])/g, (m, ch) => ch.toUpperCase());`);
  lines.push(`    if (field && process.env[key] !== '') c[field] = process.env[key];`);
  lines.push(`  }`);
  lines.push(`  credentialsByToolkit['custom'] = c;`);
  lines.push(`}`);
  lines.push('');
  lines.push('module.exports = { credentialsByToolkit, credentialGaps };');
  return lines.join('\n') + '\n';
}

// src/tools/index.js for the generated project — the runtime
// contract's tools MAP shape. Each entry wraps the copied catalog (or
// custom) tool module: the catalog convention is run(credentials,
// input) with `input` / `outputSchema` fields; the manifest convention
// is run(input, credentials) with `inputSchema` / `outputSchema`, and
// the wrapper adapts between them so arguments are never swapped. The
// WhatsApp incoming-message parser is a normal manifest entry like
// any other — the runtime detects it and excludes it from the model's
// tool set. getTool(toolkit, name) is kept for the runtime's parser
// lookup.
function toolsIndexSource(selection) {
  const lines = [
    '// Generated by Nexora assembly — the tools this agent uses, and no',
    '// others (packaging rule: per tool, not per toolkit). Map shape:',
    '// toolId -> { id, toolkit, name, description, write, inputSchema,',
    '// outputSchema, run(input, credentials) }.',
  ];
  const entries = [];
  const all = [
    ...(selection.catalogTools || []).map((t) => ({ toolkit: t.toolkit, name: t.name, requirePath: `./${t.relFile.replace(/\.js$/, '')}` })),
    ...(selection.customTools || []).map((c) => ({ toolkit: 'custom', name: c.name, requirePath: `./${c.file.replace(/\.js$/, '')}` })),
  ];
  all.forEach((t, i) => {
    lines.push(`const tool_${i} = require('${t.requirePath}');`);
  });
  lines.push('');
  lines.push('const tools = {');
  all.forEach((t, i) => {
    const id = toolIdFor(t.toolkit, t.name);
    lines.push(`  '${id}': {`);
    lines.push(`    id: '${id}',`);
    lines.push(`    toolkit: tool_${i}.toolkit,`);
    lines.push(`    name: tool_${i}.name,`);
    lines.push(`    description: tool_${i}.description,`);
    lines.push(`    write: tool_${i}.write === true,`);
    lines.push(`    inputSchema: tool_${i}.input,`);
    lines.push(`    outputSchema: tool_${i}.outputSchema || null,`);
    lines.push(`    run: (input, credentials) => tool_${i}.run(credentials, input),`);
    lines.push(`  },`);
    entries.push(id);
  });
  lines.push('};');
  lines.push('');
  lines.push('function getTool(toolkit, name) {');
  lines.push('  return Object.values(tools).find((t) => t.toolkit === toolkit && t.name === name);');
  lines.push('}');
  lines.push('');
  lines.push('module.exports = { tools, getTool };');
  lines.push('');
  return lines.join('\n');
}

// .env.example for the generated project. Every REQUIRED variable is
// marked REQUIRED with a one-line reason, and NO required variable
// carries an invented/default value — the operator supplies them all.
function envExampleSource(toolkits, port, extra) {
  const { requiredConfig = [], whatsapp = false } = extra || {};
  const lines = [
    '# Copy to .env and fill in. This project is standalone: it never',
    '# talks to Nexora, and these values never leave this folder.',
    `PORT=${port}`,
    '',
    '# REQUIRED — the auth token for POST /chat and POST /trigger',
    '# (sent as "Authorization: Bearer <token>"). The server REFUSES',
    '# TO BOOT without it. Use a long random value.',
    'AGENT_AUTH_TOKEN=',
    '',
    '# REQUIRED — the OPERATOR\'s own model key (Google AI Studio),',
    '# not a Nexora key. Without it /health reports the agent',
    '# not-ready and the executing endpoints refuse runs (503).',
    'GEMINI_API_KEY=',
    '# Optional: model id override (the runtime default is shown).',
    'GEMINI_MODEL=gemini-2.5-flash',
  ];
  if (whatsapp) {
    lines.push('');
    lines.push('# REQUIRED for WhatsApp agents — the Meta app secret: every');
    lines.push('# inbound webhook is verified against it (the');
    lines.push('# X-Hub-Signature-256 HMAC). Without it the webhook answers');
    lines.push('# 503 and /health reports the agent not-ready.');
    lines.push(`${WA_SECRET_ENV}=`);
    lines.push('# REQUIRED for the WhatsApp webhook handshake — must match');
    lines.push('# the verify token configured in the Meta app dashboard');
    lines.push('# (Webhook settings); the handshake answers 403 without it.');
    lines.push(`${WA_VERIFY_ENV}=`);
  }
  for (const toolkit of toolkits) {
    const spec = toolkitCredentials[toolkit];
    if (!spec || !spec.length) continue;
    const fields = spec.filter(
      (f) => !(toolkit === 'whatsapp' && WA_PLAIN_ENV_FIELDS.has(f.key))
    );
    if (!fields.length) continue;
    lines.push('');
    lines.push(`# ${toolkit} credentials`);
    for (const field of fields) {
      lines.push(
        field.required
          ? `# REQUIRED — ${field.label}: the ${toolkit} tools cannot run without it.`
          : `# Optional — ${field.label}.`
      );
      lines.push(`${credEnvName(toolkit, field.key)}=`);
    }
  }
  if (requiredConfig.length) {
    lines.push('');
    lines.push('# REQUIRED operator config — declared by this agent\'s brief.');
    lines.push('# The agent reports not-ready (GET /health names the missing');
    lines.push('# keys) until every one of these is set.');
    for (const entry of requiredConfig) {
      lines.push(`# ${entry.label || entry.key} — ${entry.reason || 'required by the agent\'s brief'}`);
      lines.push(`${entry.key}=`);
    }
  }
  lines.push('');
  lines.push('# Custom tools read NEXORA_CRED_CUSTOM_<FIELD> values, e.g.');
  lines.push('# NEXORA_CRED_CUSTOM_API_KEY=');
  return lines.join('\n') + '\n';
}

function dockerfileSource(port) {
  return [
    'FROM node:22-alpine',
    'WORKDIR /app',
    'COPY package*.json ./',
    // Assembly cannot guarantee a lockfile: package.json is generated
    // fresh each build (dependencies derived from the copied files'
    // require() calls) and no lockfile is produced at assembly time —
    // one appears only after the first npm install (e.g. a Tester run)
    // and is then preserved across rebuilds. So the image uses npm ci
    // whenever a lockfile is present at build time and falls back to
    // npm install when there is none.
    'RUN if [ -f package-lock.json ]; then npm ci --omit=dev; else npm install --omit=dev; fi',
    'COPY . .',
    '# Sized for a 512MB container (Module 6 runtime).',
    'ENV NODE_OPTIONS=--max-old-space-size=448',
    `ENV PORT=${port}`,
    `EXPOSE ${port}`,
    '# Run as the image\'s unprivileged node user, never root.',
    'USER node',
    'CMD ["node", "src/server.js"]',
    '',
  ].join('\n');
}

// smoke-test.js for the generated project — contract-shaped and
// deterministic: it boots src/server.js with DUMMY values for every
// required variable (auth token, the operator model key, the WhatsApp
// webhook vars when this is a WhatsApp agent, and every declared
// requiredConfig key), then asserts:
//   1. GET /health answers the contract shape with ready=true;
//   2. POST /chat without the Bearer token is refused 401;
//   3. POST /chat with the token but no sender is refused 400.
// No model call is ever made (both /chat checks are refused before a
// run starts), no network leaves the machine, and no tool credential
// is set — so the result is the same on every run, offline.
function smokeTestSource() {
  return `// Generated by Nexora assembly — smoke test for this standalone agent.
// Boots src/server.js on a random port with DUMMY required values
// (token, model key, webhook vars, declared required config), then
// checks the /health contract shape, 401 without a token, and 400
// without a sender. No model call is made. Run: npm run smoke
// Exits 0 when all checks pass, 1 otherwise.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Env var names, assembled in pieces: a credential variable's full
// name as a literal in a generated file is a redaction hazard.
const TOKEN_ENV = 'AGENT_' + 'AUTH_TOKEN';
const MODEL_KEY_ENV = 'GEMINI_' + 'API_KEY';
const WA_SECRET_ENV = 'WHATSAPP_' + 'APP_SECRET';
const WA_VERIFY_ENV = 'WHATSAPP_' + 'VERIFY_TOKEN';

const config = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'agent.config.json'), 'utf8')
);

const port = 20000 + Math.floor(Math.random() * 20000);
const base = 'http://127.0.0.1:' + port;

let failures = 0;
function pass(name) { console.log('PASS ' + name); }
function fail(name, detail) {
  failures += 1;
  console.log('FAIL ' + name + (detail ? ' — ' + detail : ''));
}

async function waitForHealth(child, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) return null;
    try {
      const res = await fetch(base + '/health');
      if (res.status === 200) return await res.json().catch(() => null);
    } catch (err) {
      // Not up yet.
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return null;
}

async function main() {
  const env = {
    ...process.env,
    PORT: String(port),
    // Keep smoke runs out of the shipped data/ directory.
    AGENT_DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'agent-smoke-')),
    [TOKEN_ENV]: 'smoke-dummy-token',
    [MODEL_KEY_ENV]: 'smoke-dummy-key',
  };
  if (config.trigger && config.trigger.type === 'whatsapp') {
    env[WA_SECRET_ENV] = 'smoke-dummy-secret';
    env[WA_VERIFY_ENV] = 'smoke-dummy-verify';
  }
  for (const entry of config.requiredConfig || []) {
    if (entry && typeof entry.key === 'string') env[entry.key] = 'smoke-dummy';
  }
  const child = spawn(
    process.execPath,
    [path.join(__dirname, 'src', 'server.js')],
    { cwd: __dirname, env, stdio: 'pipe' }
  );
  let serverLog = '';
  child.stdout.on('data', (d) => { serverLog += d; });
  child.stderr.on('data', (d) => { serverLog += d; });
  try {
    const health = await waitForHealth(child, 20000);
    if (!health) {
      fail(
        'health',
        'server did not answer GET /health with 200' +
          (child.exitCode !== null
            ? ' (server exited with code ' + child.exitCode + ')'
            : '') +
          (serverLog ? ': ' + serverLog.split('\\n').slice(0, 3).join(' ') : '')
      );
      return;
    }
    if (
      health.ok === true &&
      typeof health.name === 'string' &&
      health.ready === true &&
      Array.isArray(health.missingConfig) &&
      health.missingConfig.length === 0
    ) {
      pass('health');
    } else {
      fail('health', 'unexpected /health shape: ' + JSON.stringify(health).slice(0, 200));
    }

    let unauthRes;
    let unauthBody = null;
    try {
      unauthRes = await fetch(base + '/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sender: 'smoke', message: 'Hello, this is a smoke test.' }),
        signal: AbortSignal.timeout(10000),
      });
      unauthBody = await unauthRes.json().catch(() => null);
    } catch (err) {
      fail('chat-401', 'request failed: ' + (err && err.message ? err.message : String(err)));
      return;
    }
    if (unauthRes.status === 401 && unauthBody && unauthBody.error && unauthBody.error.code === 'unauthorized') {
      pass('chat-401');
    } else {
      fail('chat-401', 'expected HTTP 401 unauthorized, got HTTP ' + unauthRes.status + ': ' + JSON.stringify(unauthBody).slice(0, 200));
    }

    let noSenderRes;
    let noSenderBody = null;
    try {
      noSenderRes = await fetch(base + '/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + env[TOKEN_ENV],
        },
        body: JSON.stringify({ message: 'Hello, this is a smoke test.' }),
        signal: AbortSignal.timeout(10000),
      });
      noSenderBody = await noSenderRes.json().catch(() => null);
    } catch (err) {
      fail('chat-400-no-sender', 'request failed: ' + (err && err.message ? err.message : String(err)));
      return;
    }
    if (noSenderRes.status === 400 && noSenderBody && noSenderBody.error && noSenderBody.error.code === 'sender_required') {
      pass('chat-400-no-sender');
    } else {
      fail('chat-400-no-sender', 'expected HTTP 400 sender_required, got HTTP ' + noSenderRes.status + ': ' + JSON.stringify(noSenderBody).slice(0, 200));
    }
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 300));
    if (child.exitCode === null) child.kill('SIGKILL');
  }
}

main()
  .then(() => {
    if (failures) {
      console.log('SMOKE FAILED (' + failures + ' check(s))');
      process.exit(1);
    }
    console.log('SMOKE PASSED');
    process.exit(0);
  })
  .catch((err) => {
    console.log('FAIL smoke — ' + (err && err.message ? err.message : String(err)));
    process.exit(1);
  });
`;
}

function readmeSource(agent, selection, manifest, spec) {
  const toolLines = [
    ...selection.catalogTools.map((t) => `- ${t.name} (${t.toolkit}) — ${t.description}`),
    ...selection.customTools.map((c) => `- ${c.name} (custom) — ${c.description}`),
  ];
  const lines = [
    `# ${agent.name}`,
    '',
    agent.description,
    '',
    'A standalone automation agent generated by Nexora. It runs on its own:',
    'no Nexora account, server, or platform key is involved at runtime —',
    'the model key and every credential are the operator\'s own, supplied',
    'through this project\'s .env (see .env.example).',
    '',
    '## Tools it carries',
    '',
    ...(toolLines.length ? toolLines : ['- none']),
    '',
    '## Run it',
    '',
    '1. `npm install`',
    '2. `cp .env.example .env` and fill in every REQUIRED value: the auth',
    '   token, your own model key, the credentials for the tools above,',
    '   and any operator config the brief declares. Until they are all',
    '   set, GET /health reports the agent not-ready (naming the missing',
    '   variables) and the executing endpoints answer 503.',
    '3. `npm start`',
    '',
    'Endpoints: GET /health ({ ok, name, ready, missingConfig }), GET /,',
    'POST /chat and POST /trigger with a JSON body',
    '{ "sender": "<caller id>", "message": "..." } and an',
    '"Authorization: Bearer <token>" header.',
    'Docker: `docker build -t ' + manifest.slug + ' .` then run it with the',
    'same .env values; the image is sized for a 512MB container.',
    '',
    `Generated by Nexora build ${manifest.buildId} on ${manifest.createdAt}.`,
    '',
  ];
  if (spec && spec.requiredConfig && spec.requiredConfig.length) {
    const idx = lines.indexOf('## Run it');
    lines.splice(
      idx,
      0,
      '## Operator config this agent requires',
      '',
      ...spec.requiredConfig.map((e) => `- ${e.key} — ${e.label || ''} (${e.reason || ''})`),
      ''
    );
  }
  return lines.join('\n');
}

// Rebuild preservation (audit Area 1 F12): assembly wipes and rewrites
// the project folder, but the operator's own files in it — above all
// the live `.env` the generated README tells them to create there —
// are NOT assembly output and must survive a rebuild byte-identical.
// Before the wipe, every existing file that assembly does not itself
// generate is snapshotted in memory; after the new project is written,
// the snapshot is restored. Generated files are still fully replaced.
// node_modules is deliberately not preserved (it is reproducible from
// package.json via npm install, and far too large to snapshot).
// data/ is NEVER preserved (Blocker 14.2): the shipped artifact must
// not carry conversation residue from Tester/smoke runs — assembly
// always ships an empty data/ directory.
const ASSEMBLY_GENERATED_FILES = new Set([
  'package.json',
  'Dockerfile',
  '.dockerignore',
  '.env.example',
  'README.md',
  'manifest.json',
  'agent.config.json',
  'smoke-test.js',
  'src/credentials.js',
  'src/agent.js',
  'src/server.js',
  'src/runner.js',
  'src/model.js',
  'src/store.js',
  'src/logger.js',
  'src/tools/index.js',
]);

function isAssemblyGenerated(rel) {
  if (ASSEMBLY_GENERATED_FILES.has(rel)) return true;
  // Every file under src/tools/ is either a verbatim catalog copy or a
  // Builder-generated custom tool — assembly output either way.
  if (rel.startsWith('src/tools/')) return true;
  return false;
}

function snapshotPreservedFiles(projectDir) {
  const preserved = new Map();
  if (!fs.existsSync(projectDir)) return preserved;
  (function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(projectDir, full).split(path.sep).join('/');
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules' && rel !== 'data') walk(full);
      } else if (rel.startsWith('data/')) {
        // Conversation residue is never carried into a rebuilt artifact.
        continue;
      } else if (!isAssemblyGenerated(rel)) {
        preserved.set(rel, fs.readFileSync(full));
      }
    }
  })(projectDir);
  return preserved;
}

function restorePreservedFiles(projectDir, preserved) {
  for (const [rel, content] of preserved) {
    const dest = path.join(projectDir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, content);
  }
}

// Assemble the project. `files` is the Builder's Map<path, content>
// carrying the brief bundle as attached properties (files.brief,
// files.fallback, files.requiredConfig). `overrides` may supply
// { goal, fallback, requiredConfig, trigger, limits } explicitly.
// Returns { projectDir, manifest, config }.
function assemble({ agent, buildId, selection, files, log, overrides }) {
  const slug = projectSlug(agent);
  const port = projectPort(agent);
  const projectDir = path.join(outputRoot(), slug);
  const safeLog = typeof log === 'function' ? log : () => {};
  const safeFiles = files && typeof files.get === 'function' ? files : new Map();

  // Contract layer — resolved BEFORE any file is written, so a failed
  // check leaves no half-built project: the build spec (brief,
  // required config, declared trigger, limits) is compiled from the
  // blueprint/Builder outputs, the WhatsApp parser is auto-carried
  // for a whatsapp-trigger agent, and the static contract gate fails
  // the build listing every violation.
  const spec = resolveBuildSpec({ agent, selection, files: safeFiles, overrides });
  const effectiveSelection = ensureWhatsAppParser(agent, selection, spec.trigger, safeLog);
  const contractViolations = validateContract({
    agent,
    selection: effectiveSelection,
    goal: spec.goal,
    fallback: spec.fallback,
    requiredConfig: spec.requiredConfig,
    trigger: spec.trigger,
    files: safeFiles,
  });
  for (const warning of contractViolations.warnings || []) {
    safeLog('assembly', `Contract warning: ${warning}`);
  }
  if (contractViolations.length) {
    throw new Error(
      `Assembly contract check failed (${contractViolations.length} violation(s)):\n- ${contractViolations.join('\n- ')}`
    );
  }

  // Snapshot the operator's non-generated files (notably .env) before
  // the wipe; they are restored after the new project is written
  // (audit Area 1 F12). data/ is excluded — see snapshotPreservedFiles.
  const preservedFiles = snapshotPreservedFiles(projectDir);
  fs.rmSync(projectDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(projectDir, 'src', 'tools'), { recursive: true });
  // Ship an EMPTY data/ directory: no conversations.json residue.
  fs.mkdirSync(path.join(projectDir, 'data'), { recursive: true });

  // 1. Runtime base, verbatim.
  for (const name of ['server.js', 'runner.js', 'model.js', 'store.js', 'logger.js']) {
    fs.copyFileSync(
      path.join(TEMPLATE_DIR, 'src', name),
      path.join(projectDir, 'src', name)
    );
  }

  // 2. The Builder's per-agent files. In the loop era the ONLY files
  // are custom tools: src/agent.js handler code is NOT shipped (the
  // runtime never reads handlers; the brief in agent.config.json is
  // the agent), and anything else the model returned is dropped.
  for (const [filePath, content] of safeFiles) {
    if (filePath === 'src/agent.js') {
      safeLog('assembly', 'Dropped generated src/agent.js — the loop runtime ships no handler code; the brief is the agent.');
      continue;
    }
    const allowed = filePath.startsWith('src/tools/custom/') && filePath.endsWith('.js');
    if (!allowed) {
      safeLog('assembly', `Dropped unexpected generated file "${filePath}".`);
      continue;
    }
    const dest = path.join(projectDir, filePath);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, content);
  }
  for (const c of effectiveSelection.customTools) {
    if (!fs.existsSync(path.join(projectDir, 'src', 'tools', c.file))) {
      throw new Error(`Assembly failed: custom tool file src/tools/${c.file} was not generated.`);
    }
  }

  // 3. Copy ONLY the chosen catalog tool files, verbatim.
  for (const t of effectiveSelection.catalogTools) {
    const dest = path.join(projectDir, 'src', 'tools', t.relFile);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(t.file, dest);
  }

  // 4. Generated glue: agent.config.json in the runtime contract's
  // shape — brief, declared trigger, tool ids, required config,
  // limits, governance, port. NO step graph, NO workflow, NO toolMap.
  const toolIds = [
    ...effectiveSelection.catalogTools.map((t) => toolIdFor(t.toolkit, t.name)),
    ...effectiveSelection.customTools.map((c) => toolIdFor('custom', c.name)),
  ];
  const config = {
    name: agent.name,
    description: agent.description,
    goal: spec.goal,
    ...(spec.fallback ? { fallback: spec.fallback } : {}),
    trigger: spec.trigger,
    tools: toolIds,
    requiredConfig: spec.requiredConfig,
    limits: spec.limits,
    // Governance travels with the assembled agent so the generated
    // runtime can enforce writePolicy and the disabled-toolkit list
    // at its single tool-execution point.
    governance: getGovernance(agent),
    port,
  };
  fs.writeFileSync(
    path.join(projectDir, 'agent.config.json'),
    JSON.stringify(config, null, 2) + '\n'
  );
  fs.writeFileSync(path.join(projectDir, 'src', 'tools', 'index.js'), toolsIndexSource(effectiveSelection));
  const usedToolkits = [
    ...new Set([
      ...effectiveSelection.catalogTools.map((t) => t.toolkit),
      ...effectiveSelection.customTools.map(() => 'custom'),
    ]),
  ];
  fs.writeFileSync(path.join(projectDir, 'src', 'credentials.js'), credentialsSource(usedToolkits));

  // 5. package.json — dependencies derived from the require() calls of
  // every .js file now in the project (runtime base + copied tools +
  // generated files), versioned from the Nexora backend's own manifest
  // where known. The runtime base always needs express + the AI SDK.
  const deps = new Set(['express', 'ai', '@ai-sdk/google', 'zod']);
  const projectFiles = [];
  (function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.js')) projectFiles.push(full);
    }
  })(path.join(projectDir, 'src'));
  for (const file of projectFiles) {
    for (const pkg of catalog.parseRequires(fs.readFileSync(file, 'utf8'))) {
      deps.add(pkg);
    }
  }
  const dependencies = {};
  for (const name of [...deps].sort()) {
    // Audit Area 1 F14: versions come from the Nexora backend's own
    // manifest — never the floating 'latest'. A package the manifest
    // does not carry has no known-good pinned version, so assembly
    // fails with the package named instead of shipping an
    // unreproducible dependency.
    const version = (backendPkg.dependencies || {})[name];
    if (!version) {
      throw new Error(
        `Assembly failed: the generated project requires package "${name}", but it is not present in the Nexora backend manifest (backend/package.json), so no pinned version is known for it. Add the package to the backend manifest with a pinned version and rebuild.`
      );
    }
    dependencies[name] = version;
  }
  const pkg = {
    name: slug,
    version: '1.0.0',
    private: true,
    description: agent.description,
    scripts: { start: 'node src/server.js', smoke: 'node smoke-test.js' },
    dependencies,
  };
  fs.writeFileSync(path.join(projectDir, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');

  // 6. Docker, env example, README, manifest, smoke test.
  fs.writeFileSync(path.join(projectDir, 'Dockerfile'), dockerfileSource(port));
  fs.writeFileSync(
    path.join(projectDir, '.dockerignore'),
    ['.env', 'node_modules', 'data/', ''].join('\n')
  );
  fs.writeFileSync(path.join(projectDir, 'smoke-test.js'), smokeTestSource());
  fs.writeFileSync(
    path.join(projectDir, '.env.example'),
    envExampleSource(usedToolkits, port, {
      requiredConfig: spec.requiredConfig,
      whatsapp: spec.trigger.type === 'whatsapp' || usedToolkits.includes('whatsapp'),
    })
  );
  const manifest = {
    agentId: agent._id.toString(),
    agentName: agent.name,
    slug,
    buildId: String(buildId),
    createdAt: new Date().toISOString(),
    port,
    trigger: spec.trigger,
    requiredConfig: spec.requiredConfig.map((e) => e.key),
    tools: [
      ...effectiveSelection.catalogTools.map((t) => ({
        id: toolIdFor(t.toolkit, t.name),
        toolkit: t.toolkit,
        name: t.name,
        file: `src/tools/${t.relFile}`,
        custom: false,
      })),
      ...effectiveSelection.customTools.map((c) => ({
        id: toolIdFor('custom', c.name),
        toolkit: 'custom',
        name: c.name,
        file: `src/tools/${c.file}`,
        custom: true,
      })),
    ],
    packages: Object.keys(dependencies),
    preservedFiles: [...preservedFiles.keys()],
  };
  fs.writeFileSync(path.join(projectDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  fs.writeFileSync(path.join(projectDir, 'README.md'), readmeSource(agent, effectiveSelection, manifest, spec));

  // Restore the operator's preserved files last, so nothing assembly
  // wrote can shadow them (audit Area 1 F12).
  if (preservedFiles.size) {
    restorePreservedFiles(projectDir, preservedFiles);
    safeLog(
      'assembly',
      `Preserved ${preservedFiles.size} operator file(s) across the rebuild (${[...preservedFiles.keys()].join(', ')}).`
    );
  }

  safeLog(
    'assembly',
    `Assembled ${slug} at ${projectDir}: ${manifest.tools.length} tool(s), ${Object.keys(dependencies).length} package(s), port ${port}.`
  );
  return { projectDir, manifest, config };
}

module.exports = {
  assemble,
  outputRoot,
  projectSlug,
  credEnvName,
  toolIdFor,
  buildToolMap,
  validateContract,
  resolveBuildSpec,
  deriveTrigger,
  ensureWhatsAppParser,
  toolsIndexSource,
  envExampleSource,
  smokeTestSource,
};
