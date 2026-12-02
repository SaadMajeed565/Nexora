// Module 4, stage 1 — the Builder. A coding-agent stage: it reads the
// agent's reviewed blueprint (name, tools, workflow) and produces what
// the model-in-the-loop runtime actually consumes:
//
//   - the BRIEF (agent.config.json's `goal`): the instruction text the
//     agent's model works from — job, order of work, guardrails;
//   - a fallback sentence for cannot-complete cases;
//   - requiredConfig declarations for every operational value the
//     user did not supply (Blocker 6) — referenced in the brief ONLY
//     as {{config.KEY}}, never baked in as literals;
//   - one file per custom tool the catalog cannot cover.
//
// There is NO per-agent handler code anymore: the loop runtime hands
// the model the tool list every turn and the model chooses the calls,
// so the old src/agent.js ({ systemPrompt, handlers }) is not
// generated, and assembly would not ship it if it were.
//
// Tool selection is TWO-LEVEL (user decision 2026-12-01, anti-bloat):
// the model never sees all 194 tool schemas. Level 1 shows one summary
// line per toolkit and picks toolkits; Level 2 shows the full details
// of only those toolkits' tools and picks exact tools (or declares a
// custom tool need). Assembly later copies ONLY the picked tool files.
const { z } = require('zod');
const { generateStructured } = require('./model');
const catalog = require('./catalog');
const { getGovernance } = require('../governance.service');

// The toolkits governance has disabled for this agent. Disabled
// toolkits are excluded from selection at BOTH levels and are never
// re-added by the blueprint-hint logic (audit Area 1, F10).
function disabledToolkitsOf(agent) {
  return new Set(getGovernance(agent).disabledToolkits);
}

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

const requiredConfigEntrySchema = z.object({
  key: z.string().min(1),
  label: z.string().min(1),
  reason: z.string().min(1),
});

// What generation returns in the loop era: the brief bundle plus any
// custom tool files. `files` may be empty (no custom tools needed) —
// there is no mandatory src/agent.js anymore.
const briefOutputSchema = z.object({
  brief: z.string().min(1, 'A brief (goal) is required'),
  fallback: z.string().optional(),
  requiredConfig: z.array(requiredConfigEntrySchema).optional(),
  files: z
    .array(
      z.object({
        path: z.string().min(1),
        content: z.string().min(1),
      })
    )
    .optional(),
});

// A compact, complete picture of the agent for the model: its blueprint
// tools and workflow are the SPECIFICATION the brief must implement.
// The workflow steps stay in the brief as the reviewed, human-readable
// spec of the behaviour — but they are data for the brief writer, not
// code to wire: the loop runtime executes the brief, not the steps.
function agentBrief(agent) {
  const workflow = agent.workflow || [];
  const tools = (agent.tools || [])
    .map((t) => `- "${t.name}" (toolkit hint: ${t.toolkit}) — ${t.description}`)
    .join('\n');
  const steps = workflow
    .map((s) => {
      const bits = [`${s.id}: ${s.name} [${s.type}]`];
      if (s.tool) bits.push(`uses tool "${s.tool}"`);
      if (s.config && Object.keys(s.config).length) {
        bits.push(`config: ${JSON.stringify(s.config)}`);
      }
      if (s.next) bits.push(`next: ${s.next}`);
      if (s.branches?.length) {
        bits.push(`branches: ${s.branches.map((b) => `"${b.when}" -> ${b.goto}`).join('; ')}`);
      }
      if (s.else) bits.push(`else: ${s.else}`);
      return `- ${bits.join(' | ')}`;
    })
    .join('\n');
  const governance = getGovernance(agent);
  const governanceLine = governance.disabledToolkits.length
    ? `Governance: toolkits DISABLED for this agent (never select, use, or rely on them): ${governance.disabledToolkits.join(', ')}; writePolicy: ${governance.writePolicy}.`
    : `Governance: no toolkits disabled; writePolicy: ${governance.writePolicy}.`;
  const lines = [
    `Agent name: ${agent.name}`,
    `Description: ${agent.description}`,
    `Fallback behaviour: ${agent.fallback}`,
    `Triggers: ${(agent.triggers || []).join('; ') || 'a user message'}`,
    governanceLine,
    `Blueprint tools (what the agent must be able to do):\n${tools || '- none'}`,
    `Workflow (the reviewed specification of the behaviour — the brief you write must cover it, but no code wires these steps):\n${steps || '- none'}`,
  ];
  if (agent.trigger && typeof agent.trigger === 'object' && agent.trigger.type) {
    lines.push(`Declared trigger: ${JSON.stringify(agent.trigger)}`);
  }
  if (typeof agent.goal === 'string' && agent.goal) {
    lines.push(`Blueprint goal draft (the brief to refine, keeping its {{config.*}} references intact):\n${agent.goal}`);
  }
  if (Array.isArray(agent.requiredConfig) && agent.requiredConfig.length) {
    lines.push(
      `Already-declared required config (keep these declarations; reference them only as {{config.KEY}}):\n${agent.requiredConfig
        .map((e) => `- ${e.key} — ${e.label || ''} (${e.reason || ''})`)
        .join('\n')}`
    );
  }
  return lines.join('\n');
}

const LEVEL1_SYSTEM = `You are Nexora's Builder, a coding agent that assembles standalone automation agents. This is LEVEL 1 of tool selection: you see one summary line per toolkit in the tool catalog — never the full tool list.

Pick the toolkits this agent needs to do its job, based on its blueprint tools and workflow. The blueprint's own toolkit hints are a strong signal: include a hinted toolkit unless it clearly does not fit. Pick the smallest set that covers every blueprint tool. If a blueprint capability matches NO toolkit line at all, still pick the closest toolkits for the rest — the missing capability is handled as a custom tool in Level 2, so name it in "notes". Return only toolkit names exactly as written before the " — " on each line.`;

async function selectToolkits(agent, log) {
  const disabled = disabledToolkitsOf(agent);
  // Governance-disabled toolkits are not even shown at Level 1.
  const lines = catalog
    .toolkitSummaryLines()
    .filter((line) => !disabled.has(line.split(' — ')[0]));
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
    if (disabled.has(tk)) {
      log('builder', `Level 1 picked toolkit "${tk}", which governance disables for this agent — ignored.`);
    } else if (known.has(tk)) {
      if (!picked.includes(tk)) picked.push(tk);
    } else {
      log('builder', `Level 1 picked unknown toolkit "${tk}" — ignored.`);
    }
  }
  // Blueprint hints are part of the reviewed spec: never drop a hinted
  // toolkit the model missed — EXCEPT a governance-disabled one, which
  // must never be force re-added (audit Area 1, F10).
  for (const t of agent.tools || []) {
    if (!t.toolkit || !known.has(t.toolkit) || picked.includes(t.toolkit)) continue;
    if (disabled.has(t.toolkit)) {
      log('builder', `Level 1: blueprint-hinted toolkit "${t.toolkit}" is disabled by governance — NOT re-added.`);
      continue;
    }
    picked.push(t.toolkit);
    log('builder', `Level 1: added blueprint-hinted toolkit "${t.toolkit}".`);
  }
  if (!picked.length) {
    throw new Error(
      disabled.size
        ? 'Builder Level 1 selected no usable toolkits (governance-disabled toolkits are excluded).'
        : 'Builder Level 1 selected no usable toolkits.'
    );
  }
  log('builder', `Level 1 selected toolkits: ${picked.join(', ')}.`);
  return picked;
}

const LEVEL2_SYSTEM = `You are Nexora's Builder. This is LEVEL 2 of tool selection: you see the FULL details of only the toolkits chosen in Level 1.

For every blueprint tool of the agent, pick the ONE catalog tool that implements it: return its toolkit and its exact catalog "name", and set "serves" to the blueprint tool's name. Pick an extra catalog tool only when the agent's job clearly needs it. Do NOT invent tool names — a pick that is not in the lists below is discarded.

Output-contract discipline: assembly refuses to package a tool that declares no output schema (its entry below shows no "outputs:" list). If the only tool covering a capability declares no outputs, still pick it and let assembly's named finding surface the gap — never substitute a different tool that does a different job.

If the agent's channel is WhatsApp (its job is answering incoming WhatsApp messages), the selection MUST include both the WhatsApp incoming-message parser tool and a WhatsApp send tool — an agent that can receive but cannot reply does not build.

If a blueprint capability is covered by NO catalog tool in the lists, declare it in "customTools" instead: a clear name, what it must do, and why no catalog tool covers it. Custom tools are written as code by the Builder and audited hardest, so declare one only when truly needed.`;

async function selectTools(agent, toolkits, log) {
  const disabled = disabledToolkitsOf(agent);
  // Belt and braces: even if a caller passes a governance-disabled
  // toolkit in, it is never detailed to the model or picked below.
  const allowedToolkits = (toolkits || []).filter((tk) => {
    if (disabled.has(tk)) {
      log('builder', `Level 2: toolkit "${tk}" is disabled by governance — excluded from selection.`);
      return false;
    }
    return true;
  });
  const details = allowedToolkits.map((tk) => catalog.toolkitDetail(tk)).join('\n\n');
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
    if (disabled.has(pick.toolkit)) {
      log('builder', `Level 2 picked tool "${pick.toolkit}/${pick.name}" from a governance-disabled toolkit — discarded.`);
      continue;
    }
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

// The generation contract for the loop runtime. Kept in one place:
// generation and repair prompts share it verbatim.
const BRIEF_CONTRACT = `The generated project is a standalone Node.js agent running a MODEL-IN-THE-LOOP runtime. There is NO step graph, NO workflow runner and NO per-agent handler code: at run time the agent's model receives the brief plus the full tool list (real catalog descriptions and input schemas) and chooses the tool calls itself, inside hard limits. You do NOT write src/agent.js, server code, step wiring, handlers, or routing logic. You produce exactly three things:

1. "brief" — the agent's goal text: the system instruction its model works from. Write it as direct instructions covering:
   - the agent's job and the order to do the work in (look things up before answering from them; check before creating);
   - GUARDRAILS, always: answer only from content a tool actually retrieved — never from memory or invention; when a lookup finds nothing, say honestly that it was not found (a failed tool call is a FAILURE, never "not found" — report it as a failure or try a different approach); hand over to a human using the configured handover target when the task cannot be completed; never claim a message was sent, a record was created, or any other side effect happened unless the tool that does it returned success;
   - the agent's tools referred to ONLY by what they really do — the catalog descriptions in the selection brief below are the ground truth of each tool's capability and return shape; never attribute a capability, field, or behaviour to a tool that its description does not state.
   - NEVER instruct the model to call the incoming-message parser / ingress tool (for example a "Read incoming messages" tool that parses the incoming WhatsApp/webhook payload): the customer's message is already in the conversation the model receives, and that parser is plumbing excluded from the model's tool set, so any brief step telling the model to call it is unactionable.
2. "fallback" — one sentence the agent uses when it cannot complete a task (for example: apologise, say plainly what could not be done, and offer the human handover).
3. "requiredConfig" — declarations for operator-supplied values, under the NEVER-INVENT rule below.

NEVER-INVENT RULE (mandatory): any concrete operational value the user did NOT supply — spreadsheet IDs, sheet ranges, recipient addresses, channel names or IDs, handover phone numbers, search scopes, folder or document IDs — must be declared as a requiredConfig entry { key: "<ENV_NAME>", label: "<what it is>", reason: "<why the agent needs it>" } and referenced in the brief ONLY as {{config.ENV_NAME}} — never baked into the brief (or anywhere else) as a literal. Keys are ENV names: uppercase letters, digits and underscores, starting with a letter or underscore. Values the user DID supply may appear as literals.

CRM / LEAD RULE (mandatory for lead-capture and CRM-shaped agents): the brief must instruct the agent to (a) create a contact ONLY when the submitter provided a valid email address — an address merely mentioned in passing or belonging to someone else is not the submitter's; (b) ALWAYS check for an existing contact first; (c) if that check errors, do NOT create — report the failure honestly. Dedupe fails closed, never open.

4. Custom tool files — ONLY the custom tools declared in the selection, one file each at "src/tools/<file>" where <file> is given for each below. A custom tool file follows the catalog contract EXACTLY:
   - CommonJS, self-contained: only its own npm SDK (if any), zod, and Node built-ins. No relative requires, no Nexora imports.
   - Never reads process.env, never hardcodes any credential or key.
   - Starts with a header comment naming the tool and an "Expected credentials: { ... }" line.
   - Exports { toolkit: 'custom', name: '<the tool name>', description: '<one line>', write: <true if the tool changes anything outside the agent, false if it only reads>, input: <a zod object schema>, outputSchema: <a zod schema for the return value — REQUIRED, assembly refuses tools without one>, run: async (credentials, input) => ({ ... }) }.
   - run() validates credentials first and throws a clear Error('<name>: credentials are required (...)') when they are missing.

Rules: no placeholders or TODOs in tool code, no secrets or API keys anywhere (credentials always arrive as the credentials argument), no require() of anything outside the file's own SDK + zod + Node built-ins. The brief is prose, not code — the never-invent rule above is the one place a {{config.KEY}} reference is required, and it is not a placeholder: it is how declared config reaches the brief.`;

function selectionBrief(selection) {
  const cat = selection.catalogTools
    .map((t) => {
      const fields =
        t.inputs && t.inputs.length
          ? ` | inputs: ${t.inputs.map((f) => `${f.name}: ${f.type} (${f.required ? 'required' : 'optional'})`).join(', ')}`
          : '';
      const outputs =
        t.hasOutputSchema && Array.isArray(t.outputShape) && t.outputShape.length
          ? ` | outputs: ${t.outputShape.map((f) => `${f.name}: ${f.type} (${f.required ? 'required' : 'optional'})`).join(', ')}`
          : ' | outputs: NOT declared (assembly will refuse this tool until its catalog file declares an outputSchema)';
      return `- "${t.name}" (toolkit: ${t.toolkit}) — ${t.description}${fields}${outputs}${t.serves ? ` [implements blueprint tool "${t.serves}"]` : ''}`;
    })
    .join('\n');
  const custom = selection.customTools
    .map((c) => `- "${c.name}" at src/tools/${c.file} — ${c.description} (why custom: ${c.reason})`)
    .join('\n');
  return `Catalog tools available to the agent (already copied into the project; the runtime offers them to the model by these exact descriptions):\n${cat || '- none'}\n\nCustom tools to write:\n${custom || '- none'}`;
}

// The files Map carries the brief bundle as attached properties
// (files.brief / files.fallback / files.requiredConfig) alongside the
// custom-tool file entries: the orchestrator passes this one object
// from generation through repair rounds into assembly, so the brief
// travels with the files it was generated beside.
function bundleFiles(out, log) {
  const files = new Map();
  for (const f of out.files || []) {
    if (f.path === 'src/agent.js') {
      log('builder', 'Generated src/agent.js was dropped — the loop runtime ships no handler code; the brief is the agent.');
      continue;
    }
    files.set(f.path, f.content);
  }
  files.brief = out.brief;
  files.fallback = out.fallback || undefined;
  files.requiredConfig = out.requiredConfig || [];
  return files;
}

function assertCustomToolFiles(selection, files, log) {
  for (const c of selection.customTools || []) {
    if (!files.has(`src/tools/${c.file}`)) {
      throw new Error(`Builder did not produce the declared custom tool file src/tools/${c.file} ("${c.name}").`);
    }
  }
}

async function generateFiles(agent, selection, log) {
  const out = await generateStructured({
    system: `You are Nexora's Builder, a coding agent. Produce the brief bundle and custom tool files for a standalone automation agent.\n\n${BRIEF_CONTRACT}`,
    prompt: `${agentBrief(agent)}\n\n${selectionBrief(selection)}\n\nReturn the brief, the fallback sentence, the requiredConfig declarations, and every custom tool file listed above (no custom tools declared means no files).`,
    schema: briefOutputSchema,
    task: 'builder',
    agent,
  });
  const files = bundleFiles(out, log);
  assertCustomToolFiles(selection, files, log);
  log(
    'builder',
    `Generated the brief (${files.brief.length} chars), ${(files.requiredConfig || []).length} required-config declaration(s), and ${files.size} custom tool file(s).`
  );
  return files;
}

async function repairFiles(agent, selection, files, findings, log) {
  const currentFiles = [...files.entries()]
    .map(([p, c]) => `--- ${p} ---\n${c}`)
    .join('\n\n');
  const currentBrief = [
    `Current brief:\n${files.brief || agent.goal || '(none)'}`,
    `Current fallback: ${files.fallback || agent.fallback || '(none)'}`,
    `Current requiredConfig: ${JSON.stringify(files.requiredConfig || agent.requiredConfig || [])}`,
  ].join('\n\n');
  const problems = findings.map((f) => `- [${f.stage}] ${f.message}`).join('\n');
  const out = await generateStructured({
    system: `You are Nexora's Builder, a coding agent. The Tester and Auditor reviewed the generated project and found problems. Fix them by returning a corrected brief bundle: repair rounds repair the brief, the requiredConfig declarations, and the custom tool files — there is no handler code or step wiring to fix, so a finding about behaviour is fixed in the brief's instructions, and a finding about an undeclared value is fixed by declaring it in requiredConfig and referencing it as {{config.KEY}}.\n\n${BRIEF_CONTRACT}`,
    prompt: `${agentBrief(agent)}\n\n${selectionBrief(selection)}\n\nProblems to fix:\n${problems}\n\n${currentBrief}\n\nCurrent custom tool files:\n${currentFiles || '(none)'}\n\nReturn the full corrected brief, fallback, requiredConfig, and every custom tool file (corrected or not).`,
    schema: briefOutputSchema,
    task: 'builder',
    agent,
  });
  const merged = bundleFiles(out, log);
  // Any custom tool file the repair did not mention keeps its current
  // content (the repair was told to return them all, but a dropped
  // unchanged file must not become a missing-file failure).
  for (const [p, c] of files.entries()) {
    if (!merged.has(p)) merged.set(p, c);
  }
  assertCustomToolFiles(selection, merged, log);
  log('builder', `Repair returned a corrected brief and ${merged.size} custom tool file(s).`);
  return merged;
}

module.exports = {
  selectToolkits,
  selectTools,
  generateFiles,
  repairFiles,
  agentBrief,
  BRIEF_CONTRACT,
};
