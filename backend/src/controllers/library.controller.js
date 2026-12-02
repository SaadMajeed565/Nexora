const Agent = require('../models/Agent');
const Blueprint = require('../models/Blueprint');
const Workspace = require('../models/Workspace');
const { rankMatches } = require('../services/matching.service');
const { getMemberWorkspace } = require('../utils/workspace');
const {
  toolSchema,
  stepSchema,
  validateBlueprintSemantics,
} = require('../services/blueprint.service');

// UC-07: list prebuilt agents, with optional category + search.
async function listLibraryAgents(req, res, next) {
  try {
    const { category, search } = req.query;
    const filter = { isPrebuilt: true };
    if (category) filter.category = category;
    if (search) {
      const rx = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ name: rx }, { description: rx }, { capabilities: rx }];
    }
    const agents = await Agent.find(filter).sort({ name: 1 });
    res.json({ agents });
  } catch (err) {
    next(err);
  }
}

// UC-08: library agent details.
async function getLibraryAgent(req, res, next) {
  try {
    const agent = await Agent.findById(req.params.id);
    if (!agent || !agent.isPrebuilt) return res.status(404).json({ error: 'Agent not found' });
    res.json({ agent });
  } catch (err) {
    next(err);
  }
}

// FR-3.2: ranked matches for a blueprint.
async function matchAgents(req, res, next) {
  try {
    const { blueprintId } = req.query;
    if (!blueprintId) return res.status(400).json({ error: 'blueprintId is required' });
    const blueprint = await Blueprint.findById(blueprintId);
    if (!blueprint) return res.status(404).json({ error: 'Blueprint not found' });
    const isOwner = blueprint.owner.toString() === req.user._id.toString();
    if (!isOwner) {
      const workspace = await Workspace.findById(blueprint.workspace);
      const isMember =
        workspace && workspace.members.some((m) => m.user.toString() === req.user._id.toString());
      if (!isMember) return res.status(403).json({ error: 'Not your blueprint' });
    }
    const library = await Agent.find({ isPrebuilt: true });
    const matches = rankMatches(blueprint, library).map(({ agent, match }) => ({ agent, match }));
    res.json({ matches });
  } catch (err) {
    next(err);
  }
}

// UC-09: adopt a library agent — use directly, or customize with overrides.
// (Phase 1 customize = edit name/description/fallback at adopt time;
// the full pipeline customization is Module 4, Phase 2.)
const OVERRIDABLE = ['name', 'description', 'tools', 'workflow', 'triggers', 'fallback', 'capabilities', 'useCases'];

async function adoptAgent(req, res, next) {
  try {
    const { workspaceId, mode, overrides } = req.body;
    const libraryAgent = await Agent.findById(req.params.id);
    if (!libraryAgent || !libraryAgent.isPrebuilt) {
      return res.status(404).json({ error: 'Agent not found' });
    }
    const { workspace, error } = await getMemberWorkspace(workspaceId, req.user._id);
    if (error) return res.status(error.status).json({ error: error.message });
    const base = libraryAgent.toObject();
    delete base._id;
    delete base.createdAt;
    delete base.updatedAt;
    delete base.__v;
    const edited = {};
    if (mode === 'customize' && overrides) {
      OVERRIDABLE.forEach((k) => {
        if (k === 'tools' || k === 'workflow') return; // validated below
        if (overrides[k] !== undefined) edited[k] = overrides[k];
      });
      // A2-F5: customize overrides for tools/workflow are validated,
      // never copied verbatim. Tools must match the blueprint tool
      // schema and may only use toolkits the library agent itself
      // carries — adopting must never mint an agent wielding toolkits
      // it was never granted. A workflow override must pass the full
      // semantic validator (references, unique ids, decision shape,
      // tool names, cycles) against the effective tool list.
      if (overrides.tools !== undefined) {
        const parsedTools = toolSchema.array().safeParse(overrides.tools);
        if (!parsedTools.success) {
          return res.status(400).json({ error: parsedTools.error.issues[0].message });
        }
        if (!parsedTools.data.length) {
          return res.status(400).json({ error: 'At least one tool is required' });
        }
        const allowedToolkits = new Set(
          (libraryAgent.tools || []).map((t) => t.toolkit).filter(Boolean)
        );
        for (const tool of parsedTools.data) {
          if (!allowedToolkits.has(tool.toolkit)) {
            return res.status(400).json({
              error: `Tool "${tool.name}" uses toolkit "${tool.toolkit}", which is not one of this library agent's toolkits`,
            });
          }
        }
        edited.tools = parsedTools.data;
      }
      if (overrides.workflow !== undefined) {
        const parsedSteps = stepSchema.array().safeParse(overrides.workflow);
        if (!parsedSteps.success) {
          return res.status(400).json({ error: parsedSteps.error.issues[0].message });
        }
        const effectiveTools = edited.tools || base.tools || [];
        const semanticError = validateBlueprintSemantics(effectiveTools, parsedSteps.data);
        if (semanticError) {
          return res.status(400).json({ error: semanticError });
        }
        edited.workflow = parsedSteps.data;
      } else if (edited.tools) {
        // Tools replaced but the library workflow kept: every tool
        // step in that workflow must still name one of the new tools.
        const newToolNames = new Set(edited.tools.map((t) => t.name));
        for (const step of libraryAgent.workflow || []) {
          if (step.type === 'tool' && step.tool && !newToolNames.has(step.tool)) {
            return res.status(400).json({
              error: `Workflow step "${step.name}" uses tool "${step.tool}", which is not one of the override tools`,
            });
          }
        }
      }
    }
    const agent = await Agent.create({
      ...base,
      ...edited,
      isPrebuilt: false,
      owner: req.user._id,
      workspace: workspace._id,
      sourceAgent: libraryAgent._id,
      status: 'active',
    });
    res.status(201).json({ agent });
  } catch (err) {
    next(err);
  }
}

module.exports = { listLibraryAgents, getLibraryAgent, matchAgents, adoptAgent };
