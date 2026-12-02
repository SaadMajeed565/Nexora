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

// Describe one zod field: { type, required }. Unwraps the wrappers
// zod v3 puts around a field — ZodOptional / ZodDefault (both make the
// field not required) and ZodEffects (from .refine()/.transform(),
// which wraps the real schema in _def.schema) — so the reported type
// is the underlying value type, e.g. "string", not "effects".
function describeZodField(field) {
  let required = true;
  try {
    if (field && typeof field.isOptional === 'function' && field.isOptional()) {
      required = false;
    }
  } catch (e) {
    // isOptional() should not throw; stay required if it ever does.
  }
  let cur = field;
  for (let guard = 0; cur && cur._def && guard < 6; guard++) {
    const typeName = cur._def.typeName;
    if (typeName === 'ZodOptional' || typeName === 'ZodDefault') {
      required = false;
      cur = cur._def.innerType;
      continue;
    }
    if (typeName === 'ZodEffects') {
      cur = cur._def.schema;
      continue;
    }
    break;
  }
  const rawType = (cur && cur._def && cur._def.typeName) || '';
  const type = rawType.replace(/^Zod/, '').toLowerCase() || 'unknown';
  return { type, required };
}

// Extract a tool's zod input fields — [{ name, type, required }] — from
// its exported `input` schema (zod v3: an object schema's fields live
// in .shape / _def.shape()). Returns [] when the tool declares no
// object input schema. This is the tool-input contract the Builder was
// never shown (audit Area 1, F1): without the field names it invents
// config keys ("recipient" for a tool whose field is "to").
function extractInputs(mod) {
  const schema = mod && mod.input;
  if (!schema || typeof schema !== 'object') return [];
  let shape = null;
  try {
    shape =
      schema.shape ||
      (schema._def && typeof schema._def.shape === 'function'
        ? schema._def.shape()
        : null);
  } catch (e) {
    shape = null;
  }
  if (!shape || typeof shape !== 'object') return [];
  return Object.entries(shape).map(([name, field]) => ({
    name,
    ...describeZodField(field),
  }));
}

// Describe one zod OUTPUT field: { type, required }. Like
// describeZodField, but also unwraps ZodNullable (common in return
// shapes, e.g. `mimeType: string | null`) and reports it as
// "<type>|null" instead of the opaque "nullable". Kept separate so the
// input-side description behaviour above stays exactly as it was.
function describeOutputField(field) {
  let required = true;
  try {
    if (field && typeof field.isOptional === 'function' && field.isOptional()) {
      required = false;
    }
  } catch (e) {
    // isOptional() should not throw; stay required if it ever does.
  }
  let nullable = false;
  let cur = field;
  for (let guard = 0; cur && cur._def && guard < 6; guard++) {
    const typeName = cur._def.typeName;
    if (typeName === 'ZodOptional' || typeName === 'ZodDefault') {
      required = false;
      cur = cur._def.innerType;
      continue;
    }
    if (typeName === 'ZodNullable') {
      nullable = true;
      cur = cur._def.innerType;
      continue;
    }
    if (typeName === 'ZodEffects') {
      cur = cur._def.schema;
      continue;
    }
    break;
  }
  const rawType = (cur && cur._def && cur._def.typeName) || '';
  const base = rawType.replace(/^Zod/, '').toLowerCase() || 'unknown';
  return { type: nullable ? `${base}|null` : base, required };
}

// Extract a tool's declared OUTPUT contract (Blocker 4: the output half
// of the contract used to exist nowhere, so handlers were written
// against imagined return shapes). Reads the tool's exported
// `outputSchema` (a zod schema). Returns:
//   - null when the tool declares no (usable) outputSchema,
//   - [{ name, type, required }] for a zod object schema — the declared
//     top-level keys with their value types,
//   - { type } for a declared non-object schema.
// Never throws: a tool without an outputSchema (most of the catalog)
// simply yields null.
function extractOutputs(mod) {
  const schema = mod && mod.outputSchema;
  if (!schema || typeof schema !== 'object' || typeof schema.safeParse !== 'function') {
    return null;
  }
  let shape = null;
  try {
    shape =
      schema.shape ||
      (schema._def && typeof schema._def.shape === 'function'
        ? schema._def.shape()
        : null);
  } catch (e) {
    shape = null;
  }
  if (!shape || typeof shape !== 'object') {
    const rawType = (schema._def && schema._def.typeName) || '';
    return { type: rawType.replace(/^Zod/, '').toLowerCase() || 'unknown' };
  }
  return Object.entries(shape).map(([name, field]) => ({
    name,
    ...describeOutputField(field),
  }));
}

// Scan the catalog once: [{ toolkit, name, description, file, relFile,
// requires, inputs, hasOutputSchema, outputShape }] where file is the
// absolute path and relFile is '<toolkit>/<file>.js' relative to the
// tools folder, inputs is the tool's zod input fields
// ([{ name, type, required }]), hasOutputSchema says whether the tool
// declares an `outputSchema`, and outputShape is the plain description
// of that declared output (see extractOutputs; null when undeclared).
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
      const outputShape = extractOutputs(mod);
      out.push({
        toolkit: mod.toolkit,
        name: mod.name,
        description: mod.description || '',
        file,
        relFile: `${toolkit}/${fileName}`,
        requires: parseRequires(source),
        inputs: extractInputs(mod),
        hasOutputSchema: outputShape !== null,
        outputShape,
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

// Level 2 detail for ONE toolkit: every tool with its description, the
// exact catalog name the Builder must reference, and its zod input
// fields (name, type, required) — the field names are the contract the
// generated step configs must use verbatim (audit Area 1, F1). When a
// tool declares an outputSchema, its output fields are appended the
// same way, so generated code can consume the REAL return shape
// instead of an imagined one (Blocker 4); tools without a declared
// output keep the exact previous line format.
function toolkitDetail(toolkit) {
  const lines = scanTools()
    .filter((t) => t.toolkit === toolkit)
    .map((t) => {
      const fields =
        t.inputs && t.inputs.length
          ? ` | inputs: ${t.inputs
              .map((f) => `${f.name}: ${f.type} (${f.required ? 'required' : 'optional'})`)
              .join(', ')}`
          : ' | inputs: none';
      const outputs =
        t.hasOutputSchema && Array.isArray(t.outputShape) && t.outputShape.length
          ? ` | outputs: ${t.outputShape
              .map((f) => `${f.name}: ${f.type} (${f.required ? 'required' : 'optional'})`)
              .join(', ')}`
          : '';
      return `- name: "${t.name}" — ${t.description}${fields}${outputs}`;
    });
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
  extractInputs,
  extractOutputs,
  TOOLS_DIR,
};
