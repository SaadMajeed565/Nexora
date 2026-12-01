// Pipeline catalog access: the Builder and Assembly work from the tool
// files on disk (backend/src/tools/<toolkit>/<file>.js), not just the
// loaded registry, because assembly must copy the exact files and derive
// each file's npm dependencies from its require() calls.
const fs = require('fs');
const path = require('path');
const { builtinModules } = require('module');
const toolkitCredentials = require('../../data/toolkitCredentials');

const TOOLS_DIR = path.join(__dirname, '..', '..', 'tools');
const BUILTINS = new Set([
  ...builtinModules,
  ...builtinModules.map((m) => `node:${m}`),
]);

// Top-level package name for a require() argument: 'mysql2/promise' ->
// 'mysql2', '@slack/web-api' -> '@slack/web-api'. Returns null for
// relative requires and Node built-ins.
function packageNameOf(request) {
  if (!request || request.startsWith('.') || request.startsWith('/')) return null;
  if (BUILTINS.has(request)) return null;
  const parts = request.split('/');
  return request.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

// All package names a source file requires (its own SDK + zod + ...).
function parseRequires(source) {
  const found = new Set();
  const re = /require\(\s*['"]([^'"]+)['"]\s*\)/g;
  let m;
  while ((m = re.exec(source)) !== null) {
    const pkg = packageNameOf(m[1]);
    if (pkg) found.add(pkg);
  }
  return [...found];
}

// Scan the catalog once: [{ toolkit, name, description, file, relFile,
// requires }] where file is the absolute path and relFile is
// '<toolkit>/<file>.js' relative to the tools folder.
let cache = null;
function scanTools() {
  if (cache) return cache;
  const out = [];
  for (const toolkit of fs.readdirSync(TOOLS_DIR).sort()) {
    const dir = path.join(TOOLS_DIR, toolkit);
    if (!fs.statSync(dir).isDirectory()) continue;
    for (const fileName of fs.readdirSync(dir).sort()) {
      if (!fileName.endsWith('.js')) continue;
      const file = path.join(dir, fileName);
      const mod = require(file);
      if (!mod || !mod.toolkit || !mod.name) continue;
      const source = fs.readFileSync(file, 'utf8');
      out.push({
        toolkit: mod.toolkit,
        name: mod.name,
        description: mod.description || '',
        file,
        relFile: `${toolkit}/${fileName}`,
        requires: parseRequires(source),
      });
    }
  }
  cache = out;
  return out;
}

function findTool(toolkit, name) {
  return scanTools().find((t) => t.toolkit === toolkit && t.name === name) || null;
}

function toolkitNames() {
  return [...new Set(scanTools().map((t) => t.toolkit))].sort();
}

// Level 1 of the two-level tool selection: ONE line per toolkit — name,
// its tools, and the credential fields it needs. This is all the model
// sees of the catalog before it picks toolkits, so the full 194-tool
// catalog costs ~65 lines instead of 194 schemas.
function toolkitSummaryLines() {
  const byToolkit = new Map();
  for (const t of scanTools()) {
    if (!byToolkit.has(t.toolkit)) byToolkit.set(t.toolkit, []);
    byToolkit.get(t.toolkit).push(t.name);
  }
  return [...byToolkit.keys()].sort().map((toolkit) => {
    const creds = (toolkitCredentials[toolkit] || []).map((f) => f.key);
    const credText = creds.length ? `credentials: ${creds.join(', ')}` : 'credentials: none';
    return `${toolkit} — tools: ${byToolkit.get(toolkit).join(', ')}; ${credText}`;
  });
}

// Level 2 detail for ONE toolkit: every tool with its description and
// the exact catalog name the Builder must reference.
function toolkitDetail(toolkit) {
  const lines = scanTools()
    .filter((t) => t.toolkit === toolkit)
    .map((t) => `- name: "${t.name}" — ${t.description}`);
  return `Toolkit "${toolkit}":\n${lines.join('\n')}`;
}

module.exports = {
  scanTools,
  findTool,
  toolkitNames,
  toolkitSummaryLines,
  toolkitDetail,
  parseRequires,
  packageNameOf,
  TOOLS_DIR,
};
