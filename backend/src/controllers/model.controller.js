const Agent = require('../models/Agent');
const {
  resolveModel,
  getRoutingTable,
  modelOptions,
} = require('../services/modelRouter.service');
const audit = require('../services/audit.service');

// Model routing belongs to the agent's owner, and to everyone else it
// is invisible: a missing, prebuilt, or foreign agent is the same 404,
// exactly like the agent does not exist (the version controller's rule).
async function loadOwnedAgent(req, res) {
  const agent = await Agent.findById(req.params.agentId);
  if (
    !agent ||
    agent.isPrebuilt ||
    !agent.owner ||
    agent.owner.toString() !== req.user._id.toString()
  ) {
    res.status(404).json({ error: 'Agent not found' });
    return null;
  }
  return agent;
}

function sendServiceError(res, err) {
  const status = err && err.status ? err.status : 500;
  return res.status(status).json({
    error: err && err.message ? err.message : 'Something went wrong. Please try again.',
  });
}

function modelShape(agent) {
  return {
    model: agent.model || '',
    resolvedModel: resolveModel({ task: 'chat', agent }),
    options: modelOptions(),
    routes: getRoutingTable(),
  };
}

// GET /api/agents/:agentId/model — the agent's model override, what it
// currently resolves to for chat, the suggestion list, and the
// platform routing table.
async function getAgentModel(req, res) {
  try {
    const agent = await loadOwnedAgent(req, res);
    if (!agent) return;
    return res.json(modelShape(agent));
  } catch (err) {
    return sendServiceError(res, err);
  }
}

// A Gemini model id: 'gemini-' followed by version/name characters
// (e.g. gemini-2.5-flash, gemini-2.5-pro, gemini-3.8-flash). Anything
// else — paths, provider names, free text — can never resolve at the
// provider, so it is rejected here instead of failing late (audit
// Area 2 F14).
const GEMINI_ID_PATTERN = /^gemini-[a-z0-9]+([.\-_][a-z0-9]+)*$/i;

function isValidModelId(model) {
  return modelOptions().includes(model) || GEMINI_ID_PATTERN.test(model);
}

// PUT /api/agents/:agentId/model { model } — set or clear (empty
// string) the agent's model override. The value must be a string of at
// most 100 characters after trimming, and a non-empty value must be a
// known option or a well-formed Gemini model id; anything else is a
// 400 (audit Area 2 F14).
async function updateAgentModel(req, res) {
  try {
    const agent = await loadOwnedAgent(req, res);
    if (!agent) return;
    const raw = req.body ? req.body.model : undefined;
    if (typeof raw !== 'string') {
      return res.status(400).json({ error: 'Model must be a string.' });
    }
    const model = raw.trim();
    if (model.length > 100) {
      return res.status(400).json({ error: 'Model must be at most 100 characters.' });
    }
    if (model && !isValidModelId(model)) {
      return res.status(400).json({
        error: `Invalid model "${model}". Use one of the listed options or a Gemini model id (e.g. gemini-2.5-flash), or an empty string to clear the override.`,
      });
    }
    agent.model = model;
    await agent.save();
    await audit.record({
      owner: req.user._id,
      action: 'model.updated',
      targetType: 'agent',
      targetId: String(agent._id),
      agent: agent._id,
      summary: model
        ? `Set model for agent ${agent.name} to ${model}`
        : `Cleared the model override for agent ${agent.name}`,
      metadata: { model },
    });
    return res.json(modelShape(agent));
  } catch (err) {
    return sendServiceError(res, err);
  }
}

module.exports = { getAgentModel, updateAgentModel };
