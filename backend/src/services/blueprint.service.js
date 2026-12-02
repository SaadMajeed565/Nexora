const { generateText, Output } = require('ai');
const { createGoogleGenerativeAI } = require('@ai-sdk/google');
const { z } = require('zod');
const { resolveModel } = require('./modelRouter.service');
const catalog = require('./pipeline/catalog');

// The blueprint contract (FR-2.2, SRS 3.4.4). One source of truth: the AI
// generates against it, and the review endpoint validates edits against it.
const toolSchema = z.object({
  name: z.string().min(1, 'Tool name is required'),
  toolkit: z.string().min(1, 'Tool toolkit is required'),
  description: z.string().min(1, 'Tool description is required'),
});

const stepSchema = z.object({
  id: z.string().min(1, 'Step id is required'),
  name: z.string().min(1, 'Step name is required'),
  type: z.enum(['trigger', 'tool', 'decision', 'response']),
  tool: z.string().optional(),
  config: z.record(z.any()).optional(),
  next: z.string().optional(),
  // Decision steps route with branches + else INSTEAD of next. Branches
  // cover the named cases (if / case); else is the step id for all other
  // cases. Every goto/else must reference a step id in the same workflow
  // (checked by validateWorkflowRefs — Zod alone cannot see across steps).
  branches: z
    .array(
      z.object({
        when: z.string().min(1, 'Branch condition is required'),
        goto: z.string().min(1, 'Branch target step id is required'),
      })
    )
    .optional(),
  else: z.string().min(1, 'Else target step id is required').optional(),
});

// One operator-supplied config declaration (Blocker 6): a concrete
// operational value the agent needs at run time that the user did NOT
// supply in their prompt (a spreadsheet ID, a handover phone number, a
// Slack channel, a search scope...). The blueprint declares it here
// and references it in the goal ONLY as {{config.KEY}}; the operator
// supplies the value at deploy time, and the generated agent stays
// not-ready until they do. `key` must be a valid ENV name.
const requiredConfigEntrySchema = z.object({
  key: z.string().min(1, 'Config key is required'),
  label: z.string().min(1, 'Config label is required'),
  reason: z.string().min(1, 'Config reason is required'),
});

// The plain object schema: this exact shape is what the AI is asked
// to generate (Output.object in generateBlueprint) — it must stay a
// bare z.object so the SDK's JSON-schema conversion (and anything
// inspecting .shape) sees the fields directly.
//
// Loop-era fields: `goal` is the brief draft the model-in-the-loop
// runtime actually executes (the workflow below stays as the
// human-review specification), and `requiredConfig` declares the
// operator-supplied values the goal depends on. Both are optional in
// the schema so review edits from clients that predate them still
// validate; generateBlueprint refuses to return a blueprint without a
// goal (see the regeneration loop there).
const blueprintObjectSchema = z.object({
  name: z.string().min(2, 'Blueprint name is required'),
  purpose: z.string().min(10, 'Purpose must be at least 10 characters'),
  tools: z.array(toolSchema).min(1, 'At least one tool is required'),
  workflow: z.array(stepSchema).min(1, 'At least one workflow step is required'),
  triggers: z.array(z.string().min(1)).min(1, 'At least one trigger is required'),
  fallback: z.string().min(1, 'Fallback behaviour is required'),
  goal: z.string().min(1, 'Goal brief is required').optional(),
  requiredConfig: z.array(requiredConfigEntrySchema).optional(),
});

// The validating schema used on every blueprint WRITE path (review
// edits via blueprint.controller, direct parses): the field rules
// above PLUS the semantic workflow rules (A2-F8), which live across
// steps and so cannot be expressed as per-field schemas.
const blueprintSchema = blueprintObjectSchema.superRefine((blueprint, ctx) => {
  const semanticError = validateBlueprintSemantics(
    blueprint.tools,
    blueprint.workflow
  );
  if (semanticError) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: semanticError,
      path: ['workflow'],
    });
  }
});

const SYSTEM_PROMPT = `You are Nexora's Blueprint Engine. Turn the user's plain-language description into a structured agent blueprint as JSON matching the provided schema.

Rules:
- tools: use real, well-known toolkits where they fit (gmail, slack, google-calendar, github, google-sheets, telegram, whatsapp, googledocs, mongodb, discord, teams, notion, airtable, outlook, excel, webhook, http, schedule, email, mysql, postgresql, openai, anthropic, gemini, huggingface, ollama, hubspot, salesforce, pipedrive, trello, jira, stripe, shopify, woocommerce, googledrive). Each tool has a name, the toolkit it comes from, and a one-line description of what it does in this agent.
- tools are only the outside services the agent actually calls (email, sheets, calendar, chat apps, databases, APIs). The agent's own thinking is NOT a tool: never list an AI-model toolkit (openai, anthropic, gemini, huggingface, ollama) or any "AI Assistant" entry for classifying, reasoning, judging sentiment, summarizing, or writing answers. Thinking happens in decision and response steps, which name no tool.
- workflow: a connected chain of steps. The first step is a trigger. Step types: trigger, tool, decision, response. A tool step names the tool it uses in "tool"; decision and response steps have no "tool".
- Flow between steps: a non-decision step points to the following step with "next"; the last step has no "next". A decision step has NO "next" — it routes with "branches" plus "else". "branches" is a list of { "when": "<the case, in plain words>", "goto": "<id of the step for that case>" } and "else" is the id of the step for every other case. Every "goto" and "else" must be the id of a step in the same workflow, and paths should rejoin the main chain where they come back together. NEVER put if/then/else inside "config" — config holds only a tool step's settings.
- Variables: a step's config may use {{variables}} only when an earlier step produces that value or it comes from the trigger input (for example the sender's email in the incoming message). Name what a lookup or analysis step produces in its config, for example "produces": "order_details", so later steps can rely on it.
- After any search or lookup step that can come back empty, the next step must be a decision whose branches handle the not-found case: one branch or the else leads to a response step that asks for more detail or hands over to a human.
- Order steps naturally: classify or assess first, then act on the result (check sentiment before deciding to escalate; look up the data before answering from it).
- triggers: how the agent starts (for example "new email arrives", "user sends a message").
- fallback: one sentence describing what the agent does when it cannot complete a task (ask the user, log the failure, retry once).
- goal: the agent's brief — the instruction text the running agent's model works from. Write it as direct instructions to the agent: its job, the order to do things in, and the guardrails (answer only from content it actually retrieved; when a lookup finds nothing, say so honestly instead of inventing an answer; hand over to a human using the configured handover target when it cannot complete the task; never claim a message was sent or a record created unless the tool that does it succeeded). The workflow steps are the human-review specification of the same behaviour; the goal is what actually runs, so it must stand on its own.
- requiredConfig — NEVER INVENT OPERATIONAL VALUES: any concrete value the agent needs that the user did not supply in their prompt (spreadsheet IDs, sheet ranges, recipient addresses, Slack channels, handover phone numbers, search scopes, folder IDs) must NOT appear as a literal anywhere — not in step config, not in the goal. Instead declare one entry per value in "requiredConfig" ({ "key": "<ENV_NAME>", "label": "<what it is>", "reason": "<why the agent needs it>" }) and reference it in the goal ONLY as {{config.ENV_NAME}}. Keys are ENV names: uppercase letters, digits and underscores, starting with a letter or underscore. Values the user DID supply may be used as literals.
- Keep names short and clear. Do not invent tools that do not exist.`;

// Every next / else / branches[].goto must reference a step id in the
// same workflow. A dangling pointer is a broken plan: the review graph
// cannot draw it and a runner cannot follow it. Returns an error string,
// or null when the workflow is sound. Shared by every blueprint write
// path (generate + review update). When `tools` (the blueprint's tool
// list) is supplied, the full semantic validation (A2-F8) runs as well;
// without it the tool-name rule is skipped — callers like the pipeline
// Tester check tool names against their own config separately.
function validateWorkflowRefs(workflow, tools) {
  const ids = new Set((workflow || []).map((s) => s.id));
  for (const step of workflow || []) {
    const refs = [];
    if (step.next) refs.push(step.next);
    if (step.else) refs.push(step.else);
    for (const branch of step.branches || []) refs.push(branch.goto);
    for (const ref of refs) {
      if (!ids.has(ref)) {
        return `Step "${step.name}" points to step "${ref}", which does not exist in the workflow`;
      }
    }
  }
  if (!workflow || !workflow.length) return null;
  return validateWorkflowSemantics(workflow, tools);
}

// The outgoing edges of one step: `next` for linear steps, branches +
// else for decision steps. Dangling targets are dropped here — the ref
// check above reports them separately.
function stepTargets(step, ids) {
  const targets = [];
  if (step.next && ids.has(step.next)) targets.push(step.next);
  if (step.else && ids.has(step.else)) targets.push(step.else);
  for (const branch of step.branches || []) {
    if (branch.goto && ids.has(branch.goto)) targets.push(branch.goto);
  }
  return targets;
}

// Semantic workflow validation (A2-F8): the structural rules the system
// prompt describes but Zod's per-field schemas cannot see —
//   - step ids are unique;
//   - the first step is a trigger;
//   - a decision step routes with branches + else and has NO `next`;
//   - a tool step names a tool (and, when the blueprint's tool list is
//     supplied, one of those tools);
//   - no cycle that can never reach a response step (a loop with no
//     exit to a response can spin a runner forever and never answer).
// Returns an error string, or null when the workflow is sound. Assumes
// referenced ids exist (validateWorkflowRefs runs first on the write
// paths); dangling targets are simply not followed here.
function validateWorkflowSemantics(workflow, tools) {
  const steps = workflow || [];
  if (!steps.length) return 'Workflow must contain at least one step';

  const seen = new Set();
  for (const step of steps) {
    if (seen.has(step.id)) {
      return `Workflow has two steps with the same id "${step.id}" — step ids must be unique`;
    }
    seen.add(step.id);
  }

  if (steps[0].type !== 'trigger') {
    return `The first workflow step must be a trigger, but "${steps[0].name}" is a ${steps[0].type} step`;
  }

  const toolNames =
    tools == null
      ? null
      : new Set(
          (tools || []).map((t) => (typeof t === 'string' ? t : t && t.name)).filter(Boolean)
        );
  for (const step of steps) {
    if (step.type === 'decision') {
      if (step.next) {
        return `Decision step "${step.name}" uses "next" — decision steps must route with "branches" plus "else" instead`;
      }
      if (!step.branches || !step.branches.length) {
        return `Decision step "${step.name}" has no "branches" — decision steps must route with "branches" plus "else"`;
      }
      if (!step.else) {
        return `Decision step "${step.name}" has no "else" — decision steps must name the step for every other case`;
      }
    }
    if (step.type === 'tool') {
      if (!step.tool || !String(step.tool).trim()) {
        return `Tool step "${step.name}" does not name a tool`;
      }
      if (toolNames && !toolNames.has(step.tool)) {
        return `Tool step "${step.name}" uses tool "${step.tool}", which is not one of the blueprint's tools`;
      }
    }
  }

  // Cycle check: a step is in a response-less cycle when it can reach
  // itself by following edges but cannot reach any response step.
  const ids = new Set(steps.map((s) => s.id));
  const byId = new Map(steps.map((s) => [s.id, s]));
  const edges = new Map(steps.map((s) => [s.id, stepTargets(s, ids)]));
  // Steps that CAN reach a response: reverse-walk from every response.
  const reverse = new Map(steps.map((s) => [s.id, []]));
  for (const [from, targets] of edges) {
    for (const target of targets) reverse.get(target).push(from);
  }
  const canReachResponse = new Set();
  const queue = steps.filter((s) => s.type === 'response').map((s) => s.id);
  while (queue.length) {
    const id = queue.pop();
    if (canReachResponse.has(id)) continue;
    canReachResponse.add(id);
    for (const prev of reverse.get(id) || []) queue.push(prev);
  }
  const reachesSelf = (startId) => {
    const visited = new Set();
    const stack = [...(edges.get(startId) || [])];
    while (stack.length) {
      const id = stack.pop();
      if (id === startId) return true;
      if (visited.has(id)) continue;
      visited.add(id);
      for (const target of edges.get(id) || []) stack.push(target);
    }
    return false;
  };
  for (const step of steps) {
    if (!canReachResponse.has(step.id) && reachesSelf(step.id)) {
      const cycleStep = byId.get(step.id);
      return `Workflow step "${cycleStep.name}" is part of a cycle that never reaches a response step`;
    }
  }
  return null;
}

// The semantic validator for a whole blueprint: dangling references
// first, then the cross-step rules above, with the blueprint's own tool
// list as the authority for tool steps. Accepts either
// (tools, workflow) or a single blueprint-shaped object. Returns an
// error string, or null when the blueprint is sound.
function validateBlueprintSemantics(tools, workflow) {
  let toolList = tools;
  let steps = workflow;
  if (workflow === undefined && tools && typeof tools === 'object') {
    toolList = tools.tools;
    steps = tools.workflow;
  }
  if (!steps || !steps.length) return 'Workflow must contain at least one step';
  const ids = new Set(steps.map((s) => s.id));
  for (const step of steps) {
    const refs = [];
    if (step.next) refs.push(step.next);
    if (step.else) refs.push(step.else);
    for (const branch of step.branches || []) refs.push(branch.goto);
    for (const ref of refs) {
      if (!ids.has(ref)) {
        return `Step "${step.name}" points to step "${ref}", which does not exist in the workflow`;
      }
    }
  }
  return validateWorkflowSemantics(steps, toolList);
}

// ---------------------------------------------------------------------------
// Blueprint contract layer (blueprint reliability fix, 2026-12-02).
//
// The FINAL-F1 pass proved the assembly contract layer works — and that
// live blueprint generation kept violating it: step configs invented
// fields the catalog tools do not have (`recipient` for WhatsApp's
// `to`, a mongodb step with `action`/`customer_id`) and {{variables}}
// no step declares (`{{sender_phone}}`, `{{response_text}}`). The
// Builder got the cure in Phase A (its brief carries the catalog's
// exact input schemas); the blueprint brief had NONE of that — it
// listed toolkit names only, never a single field name, and never
// stated the trigger payload's shape. This layer gives the blueprint
// stage the same contract information, plus a blueprint-level contract
// validator whose named violations are fed back into regeneration
// (assembly-style checks that CAN be decided at blueprint level:
// config keys vs the catalog schemas, and {{var}} resolvability).
// ---------------------------------------------------------------------------

// The trigger payload's fields, exactly as the generated runtime seeds
// it (templates/agent-runtime runner + server webhook handler):
// { message, sender, name } — message is the incoming text, sender is
// who sent it (for WhatsApp, the customer's phone number), name is the
// sender's display name when known. There is NO sender_phone / phone /
// sender_id field, and inventing one makes the reference unresolvable.
const TRIGGER_PAYLOAD_FIELDS = ['message', 'sender', 'name'];

// Compact contract appendix built from the SAME catalog source the
// Builder brief uses (pipeline/catalog scanTools -> zod extractInputs):
// one line per toolkit, every tool with its exact input field names,
// types and required flags. The blueprint stage chooses the toolkits
// itself, so — unlike Builder Level 2, which details only the picked
// toolkits — the appendix covers the whole catalog in fields-only form
// (~49k chars). Built once per process.
let contractAppendixCache = null;
function toolContractAppendix() {
  if (contractAppendixCache) return contractAppendixCache;
  const byToolkit = new Map();
  for (const t of catalog.scanTools()) {
    if (!byToolkit.has(t.toolkit)) byToolkit.set(t.toolkit, []);
    byToolkit.get(t.toolkit).push(t);
  }
  const lines = [...byToolkit.keys()].sort().map((toolkit) => {
    const tools = byToolkit
      .get(toolkit)
      .map(
        (t) =>
          `"${t.name}"(${
            t.inputs && t.inputs.length
              ? t.inputs
                  .map((f) => `${f.name}: ${f.type} (${f.required ? 'required' : 'optional'})`)
                  .join(', ')
              : 'no inputs'
          })`
      )
      .join('; ');
    return `${toolkit}: ${tools}`;
  });
  contractAppendixCache = lines.join('\n');
  return contractAppendixCache;
}

const CONTRACT_RULES = `TOOL CONTRACT — the appendix below lists, for every toolkit, each catalog tool's EXACT input field names (with types and which are required). These fields are the only legal step-config keys:
- Name each entry in "tools" with the EXACT catalog tool name from the appendix for its toolkit (for example "Send message" — never "whatsapp_client", "whatsapp", or an invented label), so every step's config can be checked against that tool's fields.
- A tool step's "config" keys — other than the reserved keys "produces" and "compose", which steer the runner and are not tool inputs — must be EXACTLY the input field names of the catalog tool the step uses. Never invent a key: WhatsApp "Send message" takes "to" and "message" (there is no "recipient"); a mongodb tool takes "database"/"collection"/"filter"/"document" (there is no "action" or "customer_id").
- For a step that sends a user-facing message, do NOT set a literal value for the message-text field; instead add "compose": { "field": "<that field's name>" } so the agent's model writes the text at run time.

TRIGGER AND VARIABLE CONTRACT:
- The trigger step MUST declare what it produces: give it "config": { "produces": "incoming_message" } (use that exact produces name for message / chat / email triggers).
- The trigger payload is an object with EXACTLY these fields: "message" (the incoming text), "sender" (who sent it — for WhatsApp the customer's phone number), "name" (the sender's display name, may be absent). There is NO "sender_phone", "phone", or "sender_id" field.
- A {{variable}} reference is legal ONLY when its head is "message" (the incoming text), a step id, or a "produces" name declared in an EARLIER step's config (the trigger's included). Dotted references into the trigger payload may use only its fields above: {{incoming_message.sender}} and {{incoming_message.message}} are legal; {{sender_phone}}, {{response_text}}, and any other undeclared name are FORBIDDEN and will be rejected.
- Every value a later step needs from an earlier step must be named in that earlier step's config as "produces": "<name>", and later steps reference it as {{<name>}} or {{<name>.<field>}}.`;

// The full brief for blueprint generation: the original system prompt
// plus the contract rules and the catalog appendix. Exported so the
// module2 harness can prove the brief actually carries the schema and
// trigger-variable information.
function buildBlueprintSystemPrompt() {
  return `${SYSTEM_PROMPT}\n\n${CONTRACT_RULES}\n\nTOOL INPUT APPENDIX (exact catalog field names per tool):\n${toolContractAppendix()}`;
}

// Reserved step-config keys: they steer the runner, they are NOT tool
// inputs (same set assembly's validateContract uses).
const BLUEPRINT_RESERVED_CONFIG_KEYS = new Set(['produces', 'compose']);

// A requiredConfig key becomes an environment variable name in the
// generated project, so it must be a valid ENV name.
const ENV_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

// Loop-era contract checks for the goal + requiredConfig pair
// (Blocker 6): every {{config.KEY}} the goal references must be
// declared, and every declaration must be well-formed. Returns named
// violation strings ([] when sound, or when the blueprint predates
// the loop fields and carries neither).
function validateRequiredConfig(blueprint) {
  const violations = [];
  const entries =
    blueprint && Array.isArray(blueprint.requiredConfig)
      ? blueprint.requiredConfig
      : [];
  const declared = new Set();
  for (const entry of entries) {
    const key = entry && typeof entry.key === 'string' ? entry.key : '';
    if (!key || !ENV_NAME_PATTERN.test(key)) {
      violations.push(
        `requiredConfig entry "${key || '(missing key)'}" is malformed: "key" must be a valid ENV name (letters, digits and underscores, starting with a letter or underscore).`
      );
      continue;
    }
    if (declared.has(key)) {
      violations.push(`requiredConfig declares "${key}" more than once.`);
      continue;
    }
    declared.add(key);
    if (!entry.label || !entry.reason) {
      violations.push(
        `requiredConfig entry "${key}" is malformed: it needs a "label" and a "reason" so the operator knows what to supply.`
      );
    }
  }
  const goal = blueprint && typeof blueprint.goal === 'string' ? blueprint.goal : '';
  for (const m of goal.matchAll(/\{\{config\.([A-Za-z_][A-Za-z0-9_]*)\}\}/g)) {
    if (!declared.has(m[1])) {
      violations.push(
        `Goal references {{config.${m[1]}}} but requiredConfig does not declare "${m[1]}" — declare it, or remove the reference. Invented values must be declared, never baked in as literals.`
      );
    }
  }
  return violations;
}

// Blueprint-level contract validation: the assembly contract rules
// that can be decided before a build exists —
//  (c') every tool step's config keys (minus reserved keys and the
//       compose target field) are fields of the catalog tool the
//       blueprint tool names: checked STRICTLY against that one tool
//       when the blueprint tool carries an exact catalog name, and
//       against the union of its toolkit's tools otherwise;
//  (d') every {{var}} reference resolves: its head is "message", a
//       step id, or a declared produces name; a dotted reference into
//       the trigger payload uses only the payload's real fields.
// Returns a list of named violation strings ([] when the blueprint
// honours the contract). An unknown toolkit is itself a violation —
// its steps' configs can never be checked or run.
function validateBlueprintContract(blueprint) {
  const violations = [...validateRequiredConfig(blueprint)];
  const tools = (blueprint && blueprint.tools) || [];
  const workflow = (blueprint && blueprint.workflow) || [];
  const toolsByName = new Map(tools.map((t) => [t.name, t]));
  const stepIds = new Set(workflow.map((s) => s.id));
  const producesNames = new Set(
    workflow.map((s) => s.config && s.config.produces).filter(Boolean)
  );
  const allowedHeads = new Set(['message', ...stepIds, ...producesNames]);
  const triggerStep = workflow.find((s) => s.type === 'trigger');
  const triggerHeads = new Set();
  if (triggerStep) {
    triggerHeads.add(triggerStep.id);
    if (triggerStep.config && triggerStep.config.produces) {
      triggerHeads.add(triggerStep.config.produces);
    }
  }

  const walkStrings = (value, out) => {
    if (typeof value === 'string') out.push(value);
    else if (Array.isArray(value)) value.forEach((v) => walkStrings(v, out));
    else if (value && typeof value === 'object') {
      Object.values(value).forEach((v) => walkStrings(v, out));
    }
    return out;
  };

  for (const step of workflow) {
    const config =
      step.config && typeof step.config === 'object' ? step.config : {};

    // (d') {{var}} resolvability anywhere in the step's config.
    for (const text of walkStrings(config, [])) {
      for (const m of text.matchAll(/\{\{\s*([^}]+?)\s*\}\}/g)) {
        const ref = m[1].trim();
        const parts = ref.split('.');
        const head = parts[0].split('[')[0].trim();
        if (!allowedHeads.has(head)) {
          violations.push(
            `Step "${step.id}": config references {{${ref}}} — "${head}" is not "message", a step id, or a produces name declared in the workflow (declared produces: ${[...producesNames].join(', ') || 'none'}).`
          );
          continue;
        }
        if (triggerHeads.has(head) && parts.length > 1) {
          const field = parts[1].split('[')[0].trim();
          if (!TRIGGER_PAYLOAD_FIELDS.includes(field)) {
            violations.push(
              `Step "${step.id}": config references {{${ref}}} — the trigger payload has no field "${field}" (its fields are exactly: ${TRIGGER_PAYLOAD_FIELDS.join(', ')}).`
            );
          }
        }
      }
    }

    if (step.type !== 'tool') continue;
    const bpTool = toolsByName.get(step.tool);
    if (!bpTool) continue; // the semantic validator names this case
    const catalogTools = catalog
      .scanTools()
      .filter((t) => t.toolkit === bpTool.toolkit);
    if (!catalogTools.length) {
      violations.push(
        `Step "${step.id}": tool "${step.tool}" uses toolkit "${bpTool.toolkit}", which is not in the tool catalog — its step configs cannot be checked or run.`
      );
      continue;
    }
    const exact = catalogTools.find((t) => t.name === bpTool.name) || null;
    const fieldNames = new Set(
      (exact ? [exact] : catalogTools).flatMap((t) =>
        (t.inputs || []).map((f) => f.name)
      )
    );
    const composeField =
      config.compose && typeof config.compose === 'object'
        ? config.compose.field
        : null;
    // (c') config keys vs the tool's input schema.
    for (const key of Object.keys(config)) {
      if (BLUEPRINT_RESERVED_CONFIG_KEYS.has(key)) continue;
      if (key === composeField) continue;
      if (!fieldNames.has(key)) {
        violations.push(
          exact
            ? `Step "${step.id}": config key "${key}" is not a field of tool "${bpTool.toolkit}/${exact.name}" (fields: ${[...fieldNames].join(', ')}). Config keys must be the tool's exact input field names.`
            : `Step "${step.id}": config key "${key}" is not a field of any "${bpTool.toolkit}" catalog tool (fields: ${[...fieldNames].join(', ')}). Config keys must be the exact input field names of the catalog tool the step uses — name the blueprint tool with the exact catalog tool name so this can be checked.`
        );
      }
    }
    // Compose conflict (mirrors assembly (f)): a literal value for the
    // field compose also targets.
    if (exact && composeField && config[composeField] !== undefined) {
      violations.push(
        `Step "${step.id}": config sets a literal value for "${composeField}" but compose also targets that field — remove the literal; compose generates the text before the tool runs.`
      );
    }
  }
  return violations;
}

// How many times a contract-violating blueprint is regenerated with
// the named violations fed back before generation fails loudly.
const MAX_BLUEPRINT_REGENERATIONS = 2;

// UC-04/UC-05: plain-language prompt -> structured blueprint via Gemini.
async function generateBlueprint(prompt) {
  if (!process.env.GEMINI_API_KEY) {
    const err = new Error('AI service not configured: set GEMINI_API_KEY in backend/.env');
    err.status = 503;
    throw err;
  }
  const google = createGoogleGenerativeAI({ apiKey: process.env.GEMINI_API_KEY });
  const model = resolveModel({ task: 'blueprint' });
  const system = buildBlueprintSystemPrompt();
  // Violation-feedback regeneration: a blueprint that fails the
  // semantic validator or the blueprint-level contract check is NOT
  // surfaced to the user as an unfixable 400 on the first attempt —
  // the named violations (plus the exact catalog detail for the
  // toolkits the draft used, Builder-Level-2 style) go back into a
  // regeneration prompt, up to MAX_BLUEPRINT_REGENERATIONS times. A
  // blueprint that still violates after that fails loudly; a
  // violating blueprint is never returned or stored.
  let feedback = '';
  let lastViolations = [];
  for (let attempt = 0; attempt <= MAX_BLUEPRINT_REGENERATIONS; attempt++) {
    // AI SDK v7: generateObject is deprecated — structured output now
    // goes through generateText with an Output.object setting.
    const { output } = await generateText({
      model: google(model),
      output: Output.object({ schema: blueprintObjectSchema }),
      system,
      prompt: feedback ? `${prompt}\n\n${feedback}` : prompt,
    });
    // A2-F8: generation output must pass the semantic validator too —
    // a structurally broken workflow is a 400, never a stored blueprint.
    const violations = [];
    const semanticError = validateBlueprintSemantics(output);
    if (semanticError) violations.push(semanticError);
    violations.push(...validateBlueprintContract(output));
    // The loop runtime executes the goal brief, not the step graph: a
    // blueprint without one cannot be built, so its absence is a
    // regeneration violation here (the schema keeps the field optional
    // only so older review-edit payloads still validate).
    if (!output.goal || !String(output.goal).trim()) {
      violations.push(
        'Blueprint has no "goal" brief — the running agent executes the goal, so draft it (job, order of work, guardrails) and declare any value the user did not supply in requiredConfig instead of inventing it.'
      );
    }
    if (!violations.length) return output;
    lastViolations = violations;
    const toolkitsInPlay = [
      ...new Set((output.tools || []).map((t) => t && t.toolkit).filter(Boolean)),
    ];
    const detail = toolkitsInPlay
      .map((tk) => {
        try {
          return catalog.toolkitDetail(tk);
        } catch (e) {
          return '';
        }
      })
      .filter(Boolean)
      .join('\n\n');
    feedback =
      `Your previous blueprint was REJECTED by the contract validator — it could never be built. Fix EVERY violation below and regenerate the whole blueprint:\n- ${violations.join('\n- ')}` +
      (detail
        ? `\n\nExact catalog detail for the toolkits you used (field names are the contract — use them verbatim):\n${detail}`
        : '');
  }
  const err = new Error(
    `Blueprint generation failed contract validation after ${MAX_BLUEPRINT_REGENERATIONS + 1} attempts: ${lastViolations.join('; ')}`
  );
  err.status = 400;
  throw err;
}

module.exports = {
  blueprintSchema,
  blueprintObjectSchema,
  requiredConfigEntrySchema,
  validateRequiredConfig,
  toolSchema,
  stepSchema,
  generateBlueprint,
  buildBlueprintSystemPrompt,
  toolContractAppendix,
  validateBlueprintContract,
  validateWorkflowRefs,
  validateWorkflowSemantics,
  validateBlueprintSemantics,
};
