// Module 4, stage 4 — the Auditor. Deterministic safety + consistency
// review of the assembled project (no model: these are facts, not
// opinions). Custom tools are scrutinised hardest: they are code the
// Builder invented, so they get extra checks on top of the shared ones.
//
// On top of the structural checks, the Auditor is the fail-closed gate
// on BEHAVIOUR: it consumes the Tester's result and fails the audit
// when the Tester's behavioural stage did not run or reported failures.
// The evidence arrives either explicitly (runAudit({ ..., testResult })
// — the tester result object, or a bare behavioural-evidence object via
// runAudit({ ..., behavioural })) or through the Tester's in-process
// evidence stash, which is the channel the orchestrator's wiring
// provides (it runs runTests and then runAudit in the same process).
// A standalone audit with no evidence from either channel fails
// closed: an audit that never saw the workflow execute certifies
// nothing.
//
// Error-severity findings fail the stage and go back to the Builder for
// repair; warnings are only logged.
const fs = require('fs');
const path = require('path');
const catalog = require('./catalog');

const SECRET_PATTERNS = [
  { re: /sk-[A-Za-z0-9_-]{10,}/, label: 'an OpenAI-style secret key (sk-...)' },
  { re: /sk-ant-[A-Za-z0-9_-]{8,}/, label: 'an Anthropic secret key' },
  { re: /ghp_[A-Za-z0-9]{10,}/, label: 'a GitHub personal access token' },
  { re: /xox[baprs]-[A-Za-z0-9-]{8,}/, label: 'a Slack token' },
  { re: /AKIA[0-9A-Z]{16}/, label: 'an AWS access key id' },
  { re: /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/, label: 'a private key' },
  { re: /AIza[0-9A-Za-z_-]{20,}/, label: 'a Google API key' },
  {
    re: /(api[_-]?key|client[_-]?secret|auth[_-]?token|access[_-]?token|password|secret)\s*[:=]\s*['"][^'"\n]{8,}['"]/i,
    label: 'a hardcoded credential literal',
  },
];

// Files allowed to read process.env in a generated project: the runtime
// base's own configuration points, plus smoke-test.js — the operator-side
// smoke harness at the project root, which is in the same class as
// server.js (it only passes PORT / the optional auth token through to
// the child server it boots and never touches tool credentials). Tool
// files (catalog or custom) get credentials as an argument — never from
// the environment.
const ENV_ALLOWED = new Set([
  'src/credentials.js',
  'src/server.js',
  'src/model.js',
  // Loop-runtime template files (W12): runner.js resolves required
  // config values from the environment at the single tool-execution
  // point, and store.js reads the data-directory override — both are
  // runtime-base configuration points in the same class as server.js,
  // not tool files. Tool files (catalog or custom) remain forbidden
  // from reading process.env, exactly as before.
  'src/runner.js',
  'src/store.js',
  'smoke-test.js',
]);

// Strip // and /* */ comments (string-aware) so code checks judge the
// CODE, not its comments: catalog tool files legitimately say "never
// reads process.env" in their headers. The secret scan deliberately
// runs on the RAW text — a commented-out real key is still a leak.
function stripComments(src) {
  let out = '';
  let i = 0;
  let str = null;
  while (i < src.length) {
    const c = src[i];
    if (str) {
      out += c;
      if (c === '\\') {
        out += src[i + 1] || '';
        i += 2;
        continue;
      }
      if (c === str) str = null;
      i++;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      str = c;
      out += c;
      i++;
      continue;
    }
    if (c === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

function listFiles(dir, base = dir) {
  const out = [];
  (function walk(d) {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) walk(full);
      else out.push(path.relative(base, full));
    }
  })(dir);
  return out;
}

// Resolve the Tester's behavioural evidence for this audit, in order:
// an explicit tester result / evidence object wins; otherwise the
// Tester's in-process stash for this project directory (populated by
// runTests earlier in the same process — the orchestrator's channel).
function resolveBehaviouralEvidence(args, projectDir) {
  if (args.testResult && args.testResult.behavioural) return args.testResult.behavioural;
  if (args.behavioural) return args.behavioural;
  if (args.testResult && typeof args.testResult.ran === 'boolean') return args.testResult;
  try {
    const tester = require('./tester');
    if (typeof tester.getBehaviouralEvidence === 'function') {
      return tester.getBehaviouralEvidence(projectDir);
    }
  } catch (e) {
    /* no stash available — treated as absent below */
  }
  return null;
}

function runAudit(args) {
  const { projectDir, agent, log } = args;
  const findings = [];
  const fail = (message) => findings.push({ stage: 'auditor', severity: 'error', message });
  const warn = (message) => findings.push({ stage: 'auditor', severity: 'warning', message });

  const files = listFiles(projectDir);
  const read = (rel) => fs.readFileSync(path.join(projectDir, rel), 'utf8');
  const jsFiles = files.filter((f) => f.endsWith('.js'));
  const manifest = JSON.parse(read('manifest.json'));
  const config = JSON.parse(read('agent.config.json'));
  const pkg = JSON.parse(read('package.json'));

  // 1. No hardcoded secrets anywhere (and never Nexora's platform key:
  // if the pipeline's own key value appears in the output, that is a
  // critical leak, not a style issue).
  const platformKey = process.env.GEMINI_API_KEY;
  for (const rel of files) {
    if (rel === 'package-lock.json') continue;
    const content = read(rel);
    for (const { re, label } of SECRET_PATTERNS) {
      if (re.test(content)) fail(`${rel} appears to contain ${label}. Secrets belong in the project's .env, never in code.`);
    }
    if (platformKey && platformKey.length > 10 && content.includes(platformKey)) {
      fail(`${rel} contains Nexora's platform model key. Generated projects must use the operator's own key from their .env.`);
    }
  }

  // 2. No dependency on the Nexora backend: every relative require must
  // resolve INSIDE the project, and no require may name Nexora paths.
  for (const rel of jsFiles) {
    const content = stripComments(read(rel));
    const re = /require\(\s*['"]([^'"]+)['"]\s*\)/g;
    let m;
    while ((m = re.exec(content)) !== null) {
      const request = m[1];
      if (/nexora|backend\/src/i.test(request)) {
        fail(`${rel} requires "${request}", which couples the project to the Nexora backend.`);
        continue;
      }
      if (request.startsWith('.')) {
        const resolved = path.resolve(path.dirname(path.join(projectDir, rel)), request);
        if (!resolved.startsWith(projectDir)) {
          fail(`${rel} requires "${request}", which escapes the project folder.`);
        }
      } else if (request.startsWith('/')) {
        fail(`${rel} requires the absolute path "${request}".`);
      }
    }
  }

  // 3. process.env discipline (on comment-stripped code).
  for (const rel of jsFiles) {
    if (ENV_ALLOWED.has(rel)) continue;
    if (/process\.env/.test(stripComments(read(rel)))) {
      fail(`${rel} reads process.env. Only credentials.js, server.js, model.js and smoke-test.js may do that; tools receive credentials as an argument.`);
    }
  }

  // 4. Custom tools, hardest scrutiny: no process control, no dynamic
  // code execution, the catalog contract header must be present.
  const customFiles = jsFiles.filter((f) => f.startsWith('src/tools/custom/'));
  for (const rel of customFiles) {
    const raw = read(rel);
    const content = stripComments(raw);
    if (/require\(\s*['"]child_process['"]\s*\)/.test(content)) {
      fail(`${rel} (custom tool) requires child_process — custom tools may not spawn processes.`);
    }
    if (/\beval\s*\(|new\s+Function\s*\(/.test(content)) {
      fail(`${rel} (custom tool) uses eval/Function — dynamic code execution is not allowed.`);
    }
    if (!/Expected credentials:/.test(raw)) {
      warn(`${rel} (custom tool) has no "Expected credentials:" header line.`);
    }
  }

  // 5. Consistency: manifest, disk, config and package.json must agree.
  for (const tool of manifest.tools) {
    if (!files.includes(tool.file)) {
      fail(`Manifest lists ${tool.file} but the file is not in the project.`);
    }
  }
  const onDiskTools = files.filter(
    (f) => f.startsWith('src/tools/') && f !== 'src/tools/index.js'
  );
  if (onDiskTools.length !== manifest.tools.length) {
    fail(`Project carries ${onDiskTools.length} tool file(s) but the manifest lists ${manifest.tools.length} — the packaging rule (exactly the tools the agent uses) is violated.`);
  }
  for (const [name, target] of Object.entries(config.toolMap || {})) {
    if (!files.includes(`src/tools/${target.file}`)) {
      fail(`agent.config.json maps "${name}" to src/tools/${target.file}, which is missing.`);
    }
  }
  const needed = new Set();
  for (const rel of jsFiles) {
    for (const p of catalog.parseRequires(read(rel))) needed.add(p);
  }
  for (const p of needed) {
    if (!pkg.dependencies || !(p in pkg.dependencies)) {
      fail(`package.json is missing the dependency "${p}" required by the project code.`);
    }
  }
  const envExample = read('.env.example');
  const credSource = read('src/credentials.js');
  const envNames = new Set([...credSource.matchAll(/readEnv\('([A-Z0-9_]+)'\)/g)].map((m) => m[1]));
  for (const name of envNames) {
    if (!envExample.includes(`${name}=`)) {
      fail(`.env.example does not document ${name}, which src/credentials.js reads.`);
    }
  }
  if (files.includes('.env')) {
    if (Array.isArray(manifest.preservedFiles) && manifest.preservedFiles.includes('.env')) {
      warn('operator .env preserved across rebuild (not generated)');
    } else {
      fail('The project contains a real .env file — only .env.example may be generated.');
    }
  }

  // 6. Behavioural gate (fail closed): the audit only certifies a
  // project whose workflow was actually executed by the Tester's
  // behavioural stage, with no behavioural failures. Extended (W5 /
  // Blocker 10): the evidence must carry the recorded-request log
  // itself, a truthful recorded-request count, the R1–R5 outcome
  // checks, and — for WhatsApp agents — the forged-webhook probe
  // results. Missing recorded-request evidence, any R1–R5 failure, or
  // missing forged-webhook results each fail the audit on their own,
  // even if the Tester verdict were somehow "passed".
  const evidence = resolveBehaviouralEvidence(args, projectDir);
  if (!evidence || evidence.ran !== true) {
    fail(
      'No behavioural evidence from the Tester: the behavioural stage did not run (or its result was not provided to the Auditor), so this audit cannot certify that the workflow works. Failing closed.'
    );
  } else {
    if (!Array.isArray(evidence.fetchCalls)) {
      fail(
        'Missing recorded-request evidence: the Tester evidence carries no recorded network request log (fetchCalls), so no tool outcome can be verified. Failing closed.'
      );
    }
    if (
      typeof evidence.recordedRequestCount !== 'number' ||
      evidence.recordedRequestCount <= 0
    ) {
      fail(
        'Missing recorded-request evidence (R1): the Tester recorded zero tool-bound requests, so no tool demonstrably ran. A trace is a claim, never evidence.'
      );
    }
    const outcomeChecks = evidence.outcomeChecks || {};
    for (const id of ['R1', 'R2', 'R3', 'R4', 'R5', 'forgedWebhook']) {
      if (outcomeChecks[id] === false) {
        fail(`Tester outcome check ${id} failed, so the audit fails.`);
      }
    }
    if (
      Array.isArray(evidence.failures) &&
      evidence.failures.some((f) => /^(R[1-5]|Forged-webhook):/.test(String(f)))
    ) {
      const first = evidence.failures.find((f) => /^(R[1-5]|Forged-webhook):/.test(String(f)));
      fail(`Tester outcome evidence contains a failing outcome check, so the audit fails: ${first}`);
    }
    const isWhatsAppAgent =
      (config.trigger && config.trigger.type === 'whatsapp') ||
      Object.values(config.toolMap || {}).some((t) => t && t.toolkit === 'whatsapp') ||
      (Array.isArray(config.triggers) &&
        config.triggers.some((t) => /whatsapp/i.test(String(t)))) ||
      (Array.isArray(config.tools) &&
        config.tools.some((t) => t && t.toolkit === 'whatsapp'));
    if (isWhatsAppAgent) {
      const forged = evidence.forgedWebhook;
      if (!forged || !forged.unsigned || !forged.bogus) {
        fail(
          'Missing forged-webhook results: this is a WhatsApp agent but the Tester evidence has no forged-webhook probe results (unsigned + bogus signature), so the audit cannot certify the webhook rejects forged payloads. Failing closed.'
        );
      } else {
        for (const kind of ['unsigned', 'bogus']) {
          if (forged[kind].status !== 401 || forged[kind].requestCount !== 0) {
            fail(
              `Forged-webhook probe "${kind}" did not cleanly reject: expected HTTP 401 with zero recorded vendor requests, got HTTP ${forged[kind].status} with ${forged[kind].requestCount} request(s).`
            );
          }
        }
      }
    }
    if (evidence.passed !== true) {
      const reasons = (
        Array.isArray(evidence.failures) && evidence.failures.length
          ? evidence.failures
          : ['the behavioural stage did not pass']
      )
        .slice(0, 3)
        .join(' | ');
      fail(`The Tester behavioural stage reported failures, so the audit fails: ${reasons}`);
    }
  }

  for (const f of findings.filter((x) => x.severity === 'warning')) {
    log('auditor', `Warning: ${f.message}`);
  }
  const errors = findings.filter((x) => x.severity === 'error');
  if (!errors.length) log('auditor', 'Audit clean: no secrets, no backend coupling, packaging consistent.');
  return { passed: errors.length === 0, findings };
}

module.exports = { runAudit };
