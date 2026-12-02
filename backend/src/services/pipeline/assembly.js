// Module 5 — Assembly. Turns the Builder's output into the final
// standalone project folder under generated-agents/<slug>/:
//
//   runtime base (copied verbatim from backend/src/templates/agent-runtime)
//   + the Builder's per-agent files (src/agent.js, custom tools)
//   + ONLY the catalog tool files the agent actually uses (per TOOL,
//     not per toolkit — the packaging rule), each copied verbatim
//   + generated glue: src/tools/index.js, src/credentials.js,
//     agent.config.json, package.json (dependencies derived from the
//     copied files' own require() calls), Dockerfile, .dockerignore,
//     .env.example, README.md, manifest.json, smoke-test.js.
//
// The generated project has NO dependency on the Nexora backend: every
// file it needs is inside the folder, and its credentials/model key come
// from its own .env.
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

// Map every blueprint tool name the workflow can reference to the
// assembled tool that implements it: { toolkit, catalogName, file }.
// A mapping may ONLY come from the Builder's explicit "serves" pick,
// an exact catalog-name match, or a custom tool of the same name.
// There is deliberately NO sole-toolkit fallback (audit Area 1, F9):
// guessing "the one slack tool" for a differently-named blueprint tool
// silently mis-mapped steps (a "Read incoming messages" step could be
// mapped to "Send message"); unmapped names stay unmapped and the
// contract check below fails the build for any tool step using them.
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
    log('assembly', `No assembled tool implements blueprint tool "${name}" — the contract check will fail any tool step that uses it.`);
  }
  return map;
}

// Audit Area 1, F5 (partial): if a workflow trigger indicates an
// incoming WhatsApp message, the assembled tool set MUST carry the
// WhatsApp webhook-payload parser ("Read incoming messages") — it is
// the only tool that can turn Meta's webhook payload into messages.
// Returns a selection copy with the parser added when needed; throws
// a clear error when the parser cannot be included.
function ensureWhatsAppParser(agent, selection, log) {
  const workflow = agent.workflow || [];
  const triggerTexts = [
    ...(agent.triggers || []),
    ...workflow
      .filter((s) => s.type === 'trigger')
      .flatMap((s) => [s.name || '', s.tool || '', JSON.stringify(s.config || {})]),
  ];
  if (!triggerTexts.some((t) => /whatsapp/i.test(t))) return selection;
  const already = (selection.catalogTools || []).some(
    (t) => t.toolkit === 'whatsapp' && t.name === 'Read incoming messages'
  );
  if (already) return selection;
  if (getGovernance(agent).disabledToolkits.includes('whatsapp')) {
    throw new Error(
      'Assembly contract check failed: the workflow trigger indicates an incoming WhatsApp message, so the WhatsApp "Read incoming messages" parser tool must be included, but the whatsapp toolkit is disabled by this agent\'s governance.'
    );
  }
  const parser = catalog.findTool('whatsapp', 'Read incoming messages');
  if (!parser) {
    throw new Error(
      'Assembly contract check failed: the workflow trigger indicates an incoming WhatsApp message, but the WhatsApp "Read incoming messages" parser tool was not found in the catalog, so it cannot be included.'
    );
  }
  log('assembly', 'Trigger indicates an incoming WhatsApp message — automatically carrying the WhatsApp "Read incoming messages" parser tool.');
  return {
    ...selection,
    catalogTools: [...(selection.catalogTools || []), { ...parser, serves: null }],
    customTools: [...(selection.customTools || [])],
  };
}

// Reserved step-config keys: they steer the runner, they are NOT tool
// inputs (shared contract: `compose` and `produces`).
const RESERVED_CONFIG_KEYS = new Set(['produces', 'compose']);

// Static contract check (audit Area 1, F9). Runs during assembly and
// returns a list of violation strings; assemble() fails the build when
// the list is non-empty. Checks:
//  (a) every tool step has a tool mapping;
//  (b) every mapping corresponds to its blueprint tool (a "serves"
//      pick, an exact name match, or a same-named custom tool) — never
//      a sole-toolkit guess;
//  (c) every step config key (excluding reserved produces/compose) is
//      a field of the mapped tool's input schema — the compose.field
//      target is also allowed;
//  (d) every {{var}} reference in config has a head that is `message`,
//      a step id, or a declared produces name;
//  (e) the generated agent.js only reads ctx.vars keys that are step
//      ids or produces names;
//  (f) a step config does not set a literal value for the field its
//      compose also targets (compose would overwrite it).
function validateContract({ agent, toolMap, selection, agentJsSource }) {
  const violations = [];
  const workflow = agent.workflow || [];
  const stepIds = new Set(workflow.map((s) => s.id));
  const producesNames = new Set(
    workflow.map((s) => s.config && s.config.produces).filter(Boolean)
  );
  const allowedVarHeads = new Set(['message', ...stepIds, ...producesNames]);

  const walkStrings = (value, out) => {
    if (typeof value === 'string') out.push(value);
    else if (Array.isArray(value)) value.forEach((v) => walkStrings(v, out));
    else if (value && typeof value === 'object') {
      Object.values(value).forEach((v) => walkStrings(v, out));
    }
    return out;
  };

  for (const step of workflow) {
    const config = step.config && typeof step.config === 'object' ? step.config : {};

    // (d) {{var}} references anywhere in the step's config.
    for (const text of walkStrings(config, [])) {
      for (const m of text.matchAll(/\{\{\s*([^}]+?)\s*\}\}/g)) {
        const head = m[1].split('.')[0].split('[')[0].trim();
        if (!allowedVarHeads.has(head)) {
          violations.push(
            `Step "${step.id}": config references {{${m[1].trim()}}} — "${head}" is not "message", a step id, or a produces name declared in the workflow (declared produces: ${[...producesNames].join(', ') || 'none'}).`
          );
        }
      }
    }

    if (step.type !== 'tool') continue;

    // (a) the step must name a tool and that tool must be mapped.
    if (!step.tool) {
      violations.push(`Step "${step.id}" is a tool step but names no tool.`);
      continue;
    }
    const mapping = toolMap[step.tool];
    if (!mapping) {
      violations.push(
        `Step "${step.id}": tool "${step.tool}" has no tool mapping — no Builder "serves" pick, exact name match, or custom tool implements it.`
      );
      continue;
    }

    // (b) the mapping must correspond to the blueprint tool name.
    const catalogPick = (selection.catalogTools || []).find(
      (t) => t.toolkit === mapping.toolkit && t.name === mapping.catalogName
    );
    const corresponds =
      mapping.toolkit === 'custom'
        ? mapping.catalogName === step.tool
        : !!catalogPick &&
          (catalogPick.serves === step.tool ||
            catalogPick.name.toLowerCase() === step.tool.toLowerCase());
    if (!corresponds) {
      violations.push(
        `Step "${step.id}": blueprint tool "${step.tool}" is mapped to catalog tool "${mapping.toolkit}/${mapping.catalogName}", which does not correspond to it (no "serves" pick and no exact name match) — sole-toolkit guesses are not allowed.`
      );
      continue;
    }

    // (c) + (f) config keys vs the mapped tool's input schema. Custom
    // tools have no catalog schema to check against, so they are
    // skipped here.
    if (mapping.toolkit !== 'custom') {
      const tool = catalog.findTool(mapping.toolkit, mapping.catalogName);
      const fieldNames = new Set(((tool && tool.inputs) || []).map((f) => f.name));
      const composeField =
        config.compose && typeof config.compose === 'object'
          ? config.compose.field
          : null;
      if (fieldNames.size) {
        for (const key of Object.keys(config)) {
          if (RESERVED_CONFIG_KEYS.has(key)) continue;
          if (key === composeField) continue;
          if (!fieldNames.has(key)) {
            violations.push(
              `Step "${step.id}": config key "${key}" is not a field of tool "${mapping.toolkit}/${mapping.catalogName}" (fields: ${[...fieldNames].join(', ')}). Config keys must be the tool's exact input field names.`
            );
          }
        }
      }
      // (f) compose conflict: a literal value for the composed field.
      if (composeField && config[composeField] !== undefined) {
        violations.push(
          `Step "${step.id}": config sets a literal value for "${composeField}" but compose also targets that field — remove the literal; compose generates the text before the tool runs.`
        );
      }
    }
  }

  // (e) generated agent.js ctx.vars reads.
  if (agentJsSource) {
    const allowedKeys = new Set([...stepIds, ...producesNames]);
    const seen = new Set();
    const patterns = [
      /ctx\.vars\.([A-Za-z_$][\w$]*)/g,
      /ctx\.vars\[\s*['"]([^'"]+)['"]\s*\]/g,
    ];
    for (const re of patterns) {
      for (const m of agentJsSource.matchAll(re)) {
        const key = m[1];
        if (!allowedKeys.has(key) && !seen.has(key)) {
          seen.add(key);
          violations.push(
            `Generated src/agent.js reads ctx.vars key "${key}", which is not a step id or a produces name declared in the workflow (step ids: ${[...stepIds].join(', ')}; produces: ${[...producesNames].join(', ') || 'none'}). Step results are readable only as ctx.vars['<step id>'] or ctx.vars['<produces name>'].`
          );
        }
      }
    }
  }

  return violations;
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

function toolsIndexSource(selection) {
  const requires = [];
  for (const t of selection.catalogTools) {
    requires.push(`  require('./${t.relFile.replace(/\.js$/, '')}'),`);
  }
  for (const c of selection.customTools) {
    requires.push(`  require('./${c.file.replace(/\.js$/, '')}'),`);
  }
  return [
    '// Generated by Nexora assembly — the tools this agent uses, and no',
    '// others (packaging rule: per tool, not per toolkit).',
    'const tools = [',
    ...requires,
    '];',
    '',
    'function getTool(toolkit, name) {',
    '  return tools.find((t) => t.toolkit === toolkit && t.name === name);',
    '}',
    '',
    'module.exports = { tools, getTool };',
    '',
  ].join('\n');
}

function envExampleSource(toolkits, port) {
  const lines = [
    '# Copy to .env and fill in. This project is standalone: it never',
    '# talks to Nexora, and these values never leave this folder.',
    `PORT=${port}`,
    '',
    '# The OPERATOR\'s own model key (Google AI Studio) — not a Nexora key.',
    'GEMINI_API_KEY=',
    'GEMINI_MODEL=gemini-2.5-flash',
    '',
    '# Optional but recommended: when set, POST /chat and POST /trigger',
    '# require this value as an "Authorization: Bearer <token>" header.',
    '# Leave empty only for local, trusted-network use.',
    'AGENT_AUTH_TOKEN=',
  ];
  if (toolkits.includes('whatsapp')) {
    lines.push('');
    lines.push('# WhatsApp webhook verification: must match the verify token');
    lines.push('# configured in the Meta app dashboard (Webhook settings).');
    lines.push('WHATSAPP_VERIFY_TOKEN=');
  }
  for (const toolkit of toolkits) {
    const spec = toolkitCredentials[toolkit];
    if (!spec || !spec.length) continue;
    lines.push('');
    lines.push(`# ${toolkit} credentials`);
    for (const field of spec) {
      lines.push(`${credEnvName(toolkit, field.key)}=${field.required ? '' : ''}`);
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
    'RUN npm install --omit=dev',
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

// smoke-test.js for the generated project: boots src/server.js on a
// random port with no model key (talk-only is fine), asserts
// GET /healthz answers 200 and POST /chat returns a JSON reply string
// (sending the AGENT_AUTH_TOKEN Bearer header when one is set in the
// environment), prints PASS/FAIL lines and exits non-zero on failure.
// The harness reads process.env directly: it is an operator-side
// script in the same class as server.js, and the pipeline Auditor's
// ENV_ALLOWED set includes smoke-test.js — the env-discipline rule is
// aimed at TOOL files, which must receive credentials as an argument.
// The smoke harness only passes PORT and the optional auth token
// through to the child server it boots, and never touches tool
// credentials.
function smokeTestSource() {
  return `// Generated by Nexora assembly — smoke test for this standalone agent.
// Boots src/server.js on a random port with no model key (talk-only),
// then checks GET /healthz and POST /chat. Run: npm run smoke
// Exits 0 when both checks pass, 1 otherwise.
const { spawn } = require('child_process');
const path = require('path');

// The environment: this harness is an operator-side script in the
// same class as server.js (the project auditor allows smoke-test.js
// to read process.env) — it only passes values through to the child
// server it boots. Tool files must never read the environment at all.
const ENV = process.env;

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
    if (child.exitCode !== null) return false;
    try {
      const res = await fetch(base + '/healthz');
      if (res.status === 200) return true;
    } catch (err) {
      // Not up yet.
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

async function main() {
  const env = { ...ENV, PORT: String(port) };
  // Talk-only is fine for a smoke test: force no model key, even when
  // the shell (or the project .env the server loads) carries one. An
  // empty value counts as "present" for the server's .env loader, so
  // a project .env cannot reintroduce a key either.
  env.GEMINI_API_KEY = '';
  const child = spawn(
    process.execPath,
    [path.join(__dirname, 'src', 'server.js')],
    { cwd: __dirname, env, stdio: 'pipe' }
  );
  let serverLog = '';
  child.stdout.on('data', (d) => { serverLog += d; });
  child.stderr.on('data', (d) => { serverLog += d; });
  try {
    const up = await waitForHealth(child, 20000);
    if (!up) {
      fail(
        'healthz',
        'server did not answer GET /healthz with 200' +
          (child.exitCode !== null
            ? ' (server exited with code ' + child.exitCode + ')'
            : '') +
          (serverLog
            ? ': ' + serverLog.split('\\n').slice(0, 3).join(' ')
            : '')
      );
      return;
    }
    pass('healthz');

    const headers = { 'Content-Type': 'application/json' };
    if (ENV.AGENT_AUTH_TOKEN) {
      headers.Authorization = 'Bearer ' + ENV.AGENT_AUTH_TOKEN;
    }
    let chatRes;
    let chatBody = null;
    try {
      chatRes = await fetch(base + '/chat', {
        method: 'POST',
        headers,
        body: JSON.stringify({ message: 'Hello, this is a smoke test.' }),
        signal: AbortSignal.timeout(60000),
      });
      chatBody = await chatRes.json().catch(() => null);
    } catch (err) {
      fail('chat', 'request failed: ' + (err && err.message ? err.message : String(err)));
      return;
    }
    if (
      chatRes.status === 200 &&
      chatBody &&
      typeof chatBody.reply === 'string' &&
      chatBody.reply
    ) {
      pass('chat');
    } else {
      fail(
        'chat',
        'expected HTTP 200 with a JSON reply string, got HTTP ' +
          chatRes.status +
          ': ' +
          JSON.stringify(chatBody).slice(0, 200)
      );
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

function readmeSource(agent, selection, manifest) {
  const toolLines = [
    ...selection.catalogTools.map((t) => `- ${t.name} (${t.toolkit}) — ${t.description}`),
    ...selection.customTools.map((c) => `- ${c.name} (custom) — ${c.description}`),
  ];
  return [
    `# ${agent.name}`,
    '',
    agent.description,
    '',
    'A standalone automation agent generated by Nexora. It runs on its own:',
    'no Nexora account, server, or key is involved at runtime.',
    '',
    '## Tools it carries',
    '',
    ...(toolLines.length ? toolLines : ['- none']),
    '',
    '## Run it',
    '',
    '1. `npm install`',
    '2. `cp .env.example .env` and fill in your own model key and the',
    '   credentials for the tools above.',
    '3. `npm start`',
    '',
    `Endpoints: GET /healthz, GET /, POST /chat with a JSON body { "message": "..." }.`,
    'Docker: `docker build -t ' + manifest.slug + ' .` then run it with the',
    'same .env values; the image is sized for a 512MB container.',
    '',
    `Generated by Nexora build ${manifest.buildId} on ${manifest.createdAt}.`,
    '',
  ].join('\n');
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
        if (entry.name !== 'node_modules') walk(full);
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

// Assemble the project. `files` is the Builder's Map<path, content>.
// Returns { projectDir, manifest }.
function assemble({ agent, buildId, selection, files, log }) {
  const slug = projectSlug(agent);
  const port = projectPort(agent);
  const projectDir = path.join(outputRoot(), slug);

  // Contract layer (audit Area 1, F9/F5/F10) — resolved BEFORE any
  // file is written, so a failed check leaves no half-built project:
  // the WhatsApp parser is auto-carried when a trigger needs it, the
  // tool map is built without sole-toolkit guesses, and the static
  // contract check fails the build listing every violation.
  const effectiveSelection = ensureWhatsAppParser(agent, selection, log);
  const toolMap = buildToolMap(agent, effectiveSelection, log);
  const contractViolations = validateContract({
    agent,
    toolMap,
    selection: effectiveSelection,
    agentJsSource: files.get('src/agent.js'),
  });
  if (contractViolations.length) {
    throw new Error(
      `Assembly contract check failed (${contractViolations.length} violation(s)):\n- ${contractViolations.join('\n- ')}`
    );
  }

  // Snapshot the operator's non-generated files (notably .env) before
  // the wipe; they are restored after the new project is written
  // (audit Area 1 F12).
  const preservedFiles = snapshotPreservedFiles(projectDir);
  fs.rmSync(projectDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(projectDir, 'src', 'tools'), { recursive: true });

  // 1. Runtime base, verbatim.
  for (const name of ['server.js', 'runner.js', 'model.js', 'store.js', 'logger.js']) {
    fs.copyFileSync(
      path.join(TEMPLATE_DIR, 'src', name),
      path.join(projectDir, 'src', name)
    );
  }

  // 2. The Builder's per-agent files. Only the paths the contract allows
  // are written; anything else the model returned is dropped + logged.
  for (const [filePath, content] of files) {
    const allowed =
      filePath === 'src/agent.js' ||
      (filePath.startsWith('src/tools/custom/') && filePath.endsWith('.js'));
    if (!allowed) {
      log('assembly', `Dropped unexpected generated file "${filePath}".`);
      continue;
    }
    const dest = path.join(projectDir, filePath);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, content);
  }
  if (!fs.existsSync(path.join(projectDir, 'src', 'agent.js'))) {
    throw new Error('Assembly failed: the Builder did not produce src/agent.js.');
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

  // 4. Generated glue. (toolMap was built pre-flight, above.)
  const config = {
    name: agent.name,
    description: agent.description,
    fallback: agent.fallback,
    triggers: agent.triggers || [],
    // Governance travels with the assembled agent (audit Area 1,
    // F10) so the generated runtime can enforce writePolicy and the
    // disabled-toolkit list later.
    governance: getGovernance(agent),
    port,
    tools: (agent.tools || []).map((t) => ({
      name: t.name,
      toolkit: t.toolkit,
      description: t.description,
    })),
    toolMap,
    workflow: agent.workflow || [],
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
  fs.writeFileSync(path.join(projectDir, '.env.example'), envExampleSource(usedToolkits, port));
  const manifest = {
    agentId: agent._id.toString(),
    agentName: agent.name,
    slug,
    buildId: String(buildId),
    createdAt: new Date().toISOString(),
    port,
    tools: [
      ...effectiveSelection.catalogTools.map((t) => ({
        toolkit: t.toolkit,
        name: t.name,
        file: `src/tools/${t.relFile}`,
        custom: false,
      })),
      ...effectiveSelection.customTools.map((c) => ({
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
  fs.writeFileSync(path.join(projectDir, 'README.md'), readmeSource(agent, effectiveSelection, manifest));

  // Restore the operator's preserved files last, so nothing assembly
  // wrote can shadow them (audit Area 1 F12).
  if (preservedFiles.size) {
    restorePreservedFiles(projectDir, preservedFiles);
    log(
      'assembly',
      `Preserved ${preservedFiles.size} operator file(s) across the rebuild (${[...preservedFiles.keys()].join(', ')}).`
    );
  }

  log(
    'assembly',
    `Assembled ${slug} at ${projectDir}: ${manifest.tools.length} tool(s), ${Object.keys(dependencies).length} package(s), port ${port}.`
  );
  return { projectDir, manifest, config };
}

module.exports = { assemble, outputRoot, projectSlug, credEnvName, buildToolMap, validateContract };
