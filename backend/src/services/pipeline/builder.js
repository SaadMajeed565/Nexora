// Module 4, stage 1 — the Builder. A coding-agent stage: it reads the
// agent's reviewed blueprint (name, tools, workflow) and generates the
// per-agent code of a standalone project: src/agent.js (the agent's
// brain: system prompt + per-step handlers) plus one file per custom
// tool the catalog cannot cover.
//
// Tool selection is TWO-LEVEL (user decision 2026-12-01, anti-bloat):
// the model never sees all 194 tool schemas. Level 1 shows one summary
// line per toolkit and picks toolkits; Level 2 shows the full details
// of only those toolkits' tools and picks exact tools (or declares a
// custom tool need). Assembly later copies ONLY the picked tool files.
const { z } = require('zod');
const { generateStructured } = require('./model');
const catalog = require('./catalog');

const level1Schema = z.object({
  toolkits: z.array(z.string().min(1)).min(1, 'At least one toolkit is required'),
  notes: z.string().optional(),
});

const level2Schema = z.object({
  tools: z.array(
    z.object({
      toolkit: z.string().min(1),
      name: z.string().min(1),
      // The blueprint tool (from the agent's own tool list) this catalog
      // tool implements, when the pick serves one.
      serves: z.string().optional(),
    })
  ),
  customTools: z
    .array(
      z.object({
        name: z.string().min(1),
        description: z.string().min(1),
        reason: z.string().min(1),
      })
    )
    .optional(),
});

const filesSchema = z.object({
  files: z
    .array(
      z.object({
        path: z.string().min(1),
        content: z.string().min(1),
      })
    )
    .min(1, 'At least one file is required'),
});

// A compact, complete picture of the agent for the model: its blueprint
// tools and workflow are the spec the generated code must implement.
function agentBrief(agent) {
  const tools = (agent.tools || [])
    .map((t) => `- "${t.name}" (toolkit hint: ${t.toolkit}) — ${t.description}`)
    .join('\n');
  const steps = (agent.workflow || [])
    .map((s) => {
      const bits = [`${s.id}: ${s.name} [${s.type}]`];
      if (s.tool) bits.push(`uses tool "${s.tool}"`);
      if (s.next) bits.push(`next: ${s.next}`);
      if (s.branches?.length) {
        bits.push(`branches: ${s.branches.map((b) => `"${b.when}" -> ${b.goto}`).join('; ')}`);
      }
      if (s.else) bits.push(`else: ${s.else}`);
      return `- ${bits.join(' | ')}`;
    })
    .join('\n');
  return [
    `Agent name: ${agent.name}`,
    `Description: ${agent.description}`,
    `Fallback behaviour: ${agent.fallback}`,
    `Triggers: ${(agent.triggers || []).join('; ') || 'a user message'}`,
    `Blueprint tools (what the agent must be able to do):\n${tools || '- none'}`,
    `Workflow:\n${steps || '- none'}`,
  ].join('\n');
}

const LEVEL1_SYSTEM = `You are Nexora's Builder, a coding agent that assembles standalone automation agents. This is LEVEL 1 of tool selection: you see one summary line per toolkit in the tool catalog — never the full tool list.

Pick the toolkits this agent needs to do its job, based on its blueprint tools and workflow. The blueprint's own toolkit hints are a strong signal: include a hinted toolkit unless it clearly does not fit. Pick the smallest set that covers every blueprint tool. If a blueprint capability matches NO toolkit line at all, still pick the closest toolkits for the rest — the missing capability is handled as a custom tool in Level 2, so name it in "notes". Return only toolkit names exactly as written before the " — " on each line.`;

async function selectToolkits(agent, log) {
  const lines = catalog.toolkitSummaryLines();
  const out = await generateStructured({
    system: LEVEL1_SYSTEM,
    prompt: `${agentBrief(agent)}\n\nCatalog toolkits (one line each):\n${lines.join('\n')}`,
    schema: level1Schema,
    task: 'builder',
    agent,
  });
  const known = new Set(catalog.toolkitNames());
  const picked = [];
  for (const tk of out.toolkits) {
    if (known.has(tk)) {
      if (!picked.includes(tk)) picked.push(tk);
    } else {
      log('builder', `Level 1 picked unknown toolkit "${tk}" — ignored.`);
    }
  }
  // Blueprint hints are part of the reviewed spec: never drop a hinted
  // toolkit the model missed.
  for (const t of agent.tools || []) {
    if (t.toolkit && known.has(t.toolkit) && !picked.includes(t.toolkit)) {
      picked.push(t.toolkit);
      log('builder', `Level 1: added blueprint-hinted toolkit "${t.toolkit}".`);
    }
  }
  if (!picked.length) {
    throw new Error('Builder Level 1 selected no usable toolkits.');
  }
  log('builder', `Level 1 selected toolkits: ${picked.join(', ')}.`);
  return picked;
}

const LEVEL2_SYSTEM = `You are Nexora's Builder. This is LEVEL 2 of tool selection: you see the FULL details of only the toolkits chosen in Level 1.

For every blueprint tool of the agent, pick the ONE catalog tool that implements it: return its toolkit and its exact catalog "name", and set "serves" to the blueprint tool's name. Pick an extra catalog tool only when a workflow step clearly needs it. Do NOT invent tool names — a pick that is not in the lists below is discarded.

If a blueprint capability is covered by NO catalog tool in the lists, declare it in "customTools" instead: a clear name, what it must do, and why no catalog tool covers it. Custom tools are written as code by the Builder and audited hardest, so declare one only when truly needed.`;

async function selectTools(agent, toolkits, log) {
  const details = toolkits.map((tk) => catalog.toolkitDetail(tk)).join('\n\n');
  const out = await generateStructured({
    system: LEVEL2_SYSTEM,
    prompt: `${agentBrief(agent)}\n\nAvailable catalog tools (only the Level 1 toolkits):\n\n${details}`,
    schema: level2Schema,
    task: 'builder',
    agent,
  });
  const picked = [];
  const seen = new Set();
  for (const pick of out.tools || []) {
    const entry = catalog.findTool(pick.toolkit, pick.name);
    if (!entry) {
      log('builder', `Level 2 picked unknown tool "${pick.toolkit}/${pick.name}" — discarded.`);
      continue;
    }
    const key = `${entry.toolkit}|${entry.name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    picked.push({ ...entry, serves: pick.serves || null });
  }
  const customTools = (out.customTools || []).map((c) => ({
    name: c.name,
    description: c.description,
    reason: c.reason,
    file: `custom/${c.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')}.js`,
    toolkit: 'custom',
  }));
  if (!picked.length && !customTools.length) {
    throw new Error('Builder Level 2 selected no tools and declared no custom tools.');
  }
  log(
    'builder',
    `Level 2 selected ${picked.length} catalog tool(s)` +
      (customTools.length ? ` and ${customTools.length} custom tool(s): ${customTools.map((c) => c.name).join(', ')}.` : '.')
  );
  return { catalogTools: picked, customTools };
}

// The runtime contract the generated code must fit. Kept in one place:
// generation and repair prompts share it verbatim.
const RUNTIME_CONTRACT = `The generated project is a standalone Node.js (CommonJS) Express agent. A shared runtime base is provided — you do NOT write server.js, the workflow runner, credentials loading, or the tool registry. You write ONLY these files:

1. "src/agent.js" — the agent's brain. It must export exactly:
   module.exports = { systemPrompt, handlers }
   - systemPrompt: a string that makes the model behave as this agent (name, job, tone), built from the agent's description and fallback behaviour.
   - handlers: an object mapping workflow step ids to async functions. Include a handler ONLY for steps that need custom glue; the runtime runs every other step with sensible defaults. A handler receives ctx = { tools, credentialsByToolkit, vars, input, model, step } where tools.getTool(toolkit, name) returns a catalog tool module ({ run(credentials, input) }), vars holds earlier step results, input = { message }.
     - A TOOL step handler may return { input } to override the tool call's input, or { output } to skip the call and use that value as the step result, or nothing/undefined for the default call (the step's config becomes the input).
     - A DECISION step handler may return { goto: "<step id>" } to choose the branch.
   Keep handlers small and defensive: wrap risky work in try/catch and fall back to the default behaviour.

2. One file per declared custom tool, at "src/tools/<file>" where <file> is given for each custom tool below. A custom tool file follows the catalog contract EXACTLY:
   - CommonJS, self-contained: only its own npm SDK (if any), zod, and Node built-ins. No relative requires, no Nexora imports.
   - Never reads process.env, never hardcodes any credential or key.
   - Starts with a header comment naming the tool and an "Expected credentials: { ... }" line.
   - Exports { toolkit: 'custom', name: '<the tool name>', description: '<one line>', input: <a zod object schema>, run: async (credentials, input) => ({ ... }) }.
   - run() validates credentials first and throws a clear Error('<name>: credentials are required (...)') when they are missing.

Rules for ALL files: real JavaScript, no placeholders, no TODOs, no secrets or API keys anywhere (credentials always arrive as the credentials argument), no require() of anything outside the file's own SDK + zod + Node built-ins.`;

function selectionBrief(selection) {
  const cat = selection.catalogTools
    .map((t) => `- "${t.name}" (toolkit: ${t.toolkit}) — ${t.description}${t.serves ? ` [implements blueprint tool "${t.serves}"]` : ''}`)
    .join('\n');
  const custom = selection.customTools
    .map((c) => `- "${c.name}" at src/tools/${c.file} — ${c.description} (why custom: ${c.reason})`)
    .join('\n');
  return `Catalog tools available to the agent (already copied into the project, call them via tools.getTool(toolkit, name) or let the runtime call them by workflow step):\n${cat || '- none'}\n\nCustom tools to write:\n${custom || '- none'}`;
}

async function generateFiles(agent, selection, log) {
  const out = await generateStructured({
    system: `You are Nexora's Builder, a coding agent. Generate the per-agent code files for a standalone automation agent.\n\n${RUNTIME_CONTRACT}`,
    prompt: `${agentBrief(agent)}\n\n${selectionBrief(selection)}\n\nGenerate "src/agent.js" and every custom tool file listed above. Return the files as { path, content } with the exact paths named above.`,
    schema: filesSchema,
    task: 'builder',
    agent,
  });
  const files = new Map(out.files.map((f) => [f.path, f.content]));
  log('builder', `Generated ${files.size} file(s): ${[...files.keys()].join(', ')}.`);
  return files;
}

async function repairFiles(agent, selection, files, findings, log) {
  const current = [...files.entries()]
    .map(([p, c]) => `--- ${p} ---\n${c}`)
    .join('\n\n');
  const problems = findings.map((f) => `- [${f.stage}] ${f.message}`).join('\n');
  const out = await generateStructured({
    system: `You are Nexora's Builder, a coding agent. The Tester and Auditor reviewed the generated project and found problems. Fix them by returning corrected versions of the affected files (you may return any of the project files listed below; unchanged files keep their current content).\n\n${RUNTIME_CONTRACT}`,
    prompt: `${agentBrief(agent)}\n\n${selectionBrief(selection)}\n\nProblems to fix:\n${problems}\n\nCurrent files:\n${current}\n\nReturn the corrected files as { path, content }.`,
    schema: filesSchema,
    task: 'builder',
    agent,
  });
  const merged = new Map(files);
  for (const f of out.files) merged.set(f.path, f.content);
  log('builder', `Repair returned ${out.files.length} corrected file(s).`);
  return merged;
}

module.exports = {
  selectToolkits,
  selectTools,
  generateFiles,
  repairFiles,
  agentBrief,
};
