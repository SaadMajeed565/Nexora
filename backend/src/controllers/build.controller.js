const Agent = require('../models/Agent');
const Build = require('../models/Build');
const { enqueueBuild } = require('../services/pipeline/queue');
const audit = require('../services/audit.service');

// Builds belong to the agent's owner. Mirrors the ownership checks in
// agent.controller.js: prebuilt library agents cannot be built, and
// another user's agent is a 404/403, never a leak.
async function loadOwnedAgent(req, res) {
  const agent = await Agent.findById(req.params.agentId);
  if (!agent || agent.isPrebuilt) {
    res.status(404).json({ error: 'Agent not found' });
    return null;
  }
  if (agent.owner.toString() !== req.user._id.toString()) {
    res.status(403).json({ error: 'Not your agent' });
    return null;
  }
  return agent;
}

// POST /api/agents/:agentId/builds — start a Module 4 build.
async function startBuild(req, res, next) {
  try {
    const agent = await loadOwnedAgent(req, res);
    if (!agent) return;
    const build = await Build.create({
      agent: agent._id,
      workspace: agent.workspace,
      owner: req.user._id,
      status: 'queued',
    });
    await audit.record({
      owner: req.user._id,
      action: 'build.started',
      targetType: 'build',
      targetId: String(build._id),
      agent: agent._id,
      summary: `Started a build for agent ${agent.name}`,
      metadata: { buildId: String(build._id) },
    });
    enqueueBuild(build._id);
    res.status(201).json({ build });
  } catch (err) {
    next(err);
  }
}

// GET /api/agents/:agentId/builds — the agent's builds, newest first.
async function listBuilds(req, res, next) {
  try {
    const agent = await loadOwnedAgent(req, res);
    if (!agent) return;
    const builds = await Build.find({ agent: agent._id })
      .sort({ createdAt: -1 })
      .limit(20);
    res.json({ builds });
  } catch (err) {
    next(err);
  }
}

// GET /api/builds/:buildId — one build with stage results and the log.
async function getBuild(req, res, next) {
  try {
    const build = await Build.findById(req.params.buildId);
    if (!build) return res.status(404).json({ error: 'Build not found' });
    if (build.owner.toString() !== req.user._id.toString()) {
      return res.status(403).json({ error: 'Not your build' });
    }
    res.json({ build });
  } catch (err) {
    next(err);
  }
}

module.exports = { startBuild, listBuilds, getBuild };
