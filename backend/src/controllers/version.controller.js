const Agent = require('../models/Agent');
const Build = require('../models/Build');
const Deployment = require('../models/Deployment');
const runtime = require('../services/runtime.service');
const versionService = require('../services/version.service');
const audit = require('../services/audit.service');

// Versions, rollback, and logs belong to the agent's owner, and to
// everyone else they are invisible: a missing, prebuilt, or foreign
// agent is the same 404, exactly like the agent does not exist (the
// deployment controller's rule).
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

// Runtime errors carry an HTTP status (400 bad request, 503 Docker
// unavailable) and, once a Deployment record exists, the record itself
// — the response includes it so the UI can show status 'error' with
// the recorded reason.
function publicDeployment(deployment) {
  if (!deployment) return deployment;
  const obj =
    typeof deployment.toObject === 'function'
      ? deployment.toObject()
      : { ...deployment };
  delete obj.authTokenHash;
  delete obj.authToken;
  return obj;
}

function sendServiceError(res, err) {
  const status = err && err.status ? err.status : 500;
  return res.status(status).json({
    error: err && err.message ? err.message : 'Something went wrong. Please try again.',
    deployment: err && err.deployment ? publicDeployment(err.deployment) : undefined,
  });
}

// GET /api/agents/:agentId/versions — every successful build of the
// agent as a numbered version, newest first, with the active one
// flagged. The numbering rule lives in version.service.
async function getVersions(req, res, next) {
  try {
    const agent = await loadOwnedAgent(req, res);
    if (!agent) return;
    const { versions, activeBuildId, attemptedBuildId } = await versionService.listVersions(agent);
    return res.json({ versions, activeBuildId, attemptedBuildId: attemptedBuildId || null });
  } catch (err) {
    return next(err);
  }
}

// POST /api/agents/:agentId/rollback { buildId } — roll the agent
// back to a chosen version: the target build is re-deployed through
// the Module 6 runtime flow. A build that is not this agent's (or not
// the owner's) is a 404; a failed build is a 400. When Docker is
// unavailable the response is the failed-deploy shape (503 with the
// deployment attached): the record points at the target build with
// status 'error', and the versions list reports that build as
// attemptedBuildId — NOT as the active version (audit Area 2, F10).
// A successful rollback is a fresh deploy, so it rotates the
// per-deployment auth token: the response returns the new plaintext
// exactly once as authToken, like deploy (audit Area 5, F11).
async function rollback(req, res) {
  try {
    const agent = await loadOwnedAgent(req, res);
    if (!agent) return;
    const buildId = req.body && req.body.buildId;
    if (!buildId) {
      return res.status(400).json({ error: 'A buildId is required to roll back.' });
    }
    const build = await Build.findOne({
      _id: buildId,
      agent: agent._id,
      owner: req.user._id,
    });
    if (!build) return res.status(404).json({ error: 'Build not found' });
    if (build.status !== 'succeeded') {
      return res
        .status(400)
        .json({ error: 'Only a successful build can be rolled back to.' });
    }
    const deployment = await versionService.rollback({
      agent,
      build,
      ownerId: req.user._id,
    });
    await audit.record({
      owner: req.user._id,
      action: 'rollback.performed',
      targetType: 'agent',
      targetId: String(agent._id),
      agent: agent._id,
      summary: `Rolled back agent ${agent.name} to build ${buildId}`,
      metadata: { buildId: String(buildId) },
    });
    const { versions, activeBuildId, attemptedBuildId } = await versionService.listVersions(agent);
    const authToken = deployment.authToken || null;
    return res.status(201).json({
      deployment: publicDeployment(deployment),
      versions,
      activeBuildId,
      attemptedBuildId: attemptedBuildId || null,
      authToken,
    });
  } catch (err) {
    return sendServiceError(res, err);
  }
}

// GET /api/agents/:agentId/logs?source=build|runtime&tail=200 — the
// one agent-level logs surface, in two clear flavours:
//   source=build (default): the agent's builds, newest first, each
//     with its stage results and persisted log lines.
//   source=runtime: the deployment container's logs, via the Module 6
//     runtime (tail-capped plain text). Needs a deployment; a
//     deployment without a container is a clean 400 from the runtime.
async function getLogs(req, res) {
  try {
    const agent = await loadOwnedAgent(req, res);
    if (!agent) return;
    const source =
      req.query && req.query.source ? String(req.query.source) : 'build';
    if (source === 'runtime') {
      const deployment = await Deployment.findOne({ agent: agent._id });
      if (!deployment) {
        return res.status(404).json({ error: 'Deployment not found' });
      }
      const tail = req.query && req.query.tail ? Number(req.query.tail) : 200;
      const logs = await runtime.getLogs(deployment, { tail });
      return res.json({ source: 'runtime', logs, tail });
    }
    if (source !== 'build') {
      return res
        .status(400)
        .json({ error: "Unknown logs source — use 'build' or 'runtime'." });
    }
    const builds = await versionService.getBuildLogs(agent);
    return res.json({ source: 'build', builds });
  } catch (err) {
    return sendServiceError(res, err);
  }
}

module.exports = { getVersions, rollback, getLogs };
