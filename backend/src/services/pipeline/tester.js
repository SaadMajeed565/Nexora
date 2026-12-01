// Module 4, stage 3 — the Tester. Deterministic (no model): proves the
// assembled project actually runs.
//   1. Every .js file parses (node --check).
//   2. agent.config.json is valid and its workflow references resolve
//      (same rule as blueprint review), every workflow tool step names a
//      blueprint tool, and every toolMap target file exists.
//   3. Dependencies install (npm install --omit=dev).
//   4. The tool registry + agent module load in a clean child process.
//   5. The server boots and answers /healthz and a no-key /chat smoke
//      request (talk-only mode: a real reply string, not a crash).
// Findings are returned, not thrown, so the orchestrator can feed them
// to the Builder for a repair round.
const fs = require('fs');
const path = require('path');
const { execFile, spawn } = require('child_process');
const { validateWorkflowRefs } = require('../blueprint.service');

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
      const res = await fetch(`http://127.0.0.1:${port}/healthz`);
      if (res.ok) return true;
    } catch (e) {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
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

  // 5. Boot + smoke. No model key on purpose: the generated agent must
  // boot and answer in talk-only mode with its operator key absent.
  const port = 20000 + Math.floor(Math.random() * 20000);
  const env = { ...process.env, PORT: String(port) };
  delete env.GEMINI_API_KEY;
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
    const chatRes = await fetch(`http://127.0.0.1:${port}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'Hello, this is a smoke test.' }),
    });
    const chatBody = await chatRes.json().catch(() => null);
    if (!chatRes.ok || !chatBody || typeof chatBody.reply !== 'string' || !chatBody.reply) {
      fail(`Smoke /chat failed: HTTP ${chatRes.status}, body: ${JSON.stringify(chatBody).slice(0, 200)}`);
      return { passed: false, findings };
    }
    log('tester', 'Server boots; /healthz and no-key /chat smoke OK.');
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 300));
    if (child.exitCode === null) child.kill('SIGKILL');
  }

  return { passed: findings.length === 0, findings };
}

module.exports = { runTests };
