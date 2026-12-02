const Agent = require('../models/Agent');
const Build = require('../models/Build');
const Deployment = require('../models/Deployment');
const runtime = require('../services/runtime.service');
const audit = require('../services/audit.service');

// Deployments belong to the agent's owner, and to everyone else they
// are invisible: a missing, prebuilt, or foreign agent is the same 404,
// exactly like the agent does not exist.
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

async function loadDeployment(req, res) {
  const agent = await loadOwnedAgent(req, res);
  if (!agent) return null;
  const deployment = await Deployment.findOne({ agent: agent._id });
  if (!deployment) {
    res.status(404).json({ error: 'Deployment not found' });
    return null;
  }
  return deployment;
}

// A Deployment as API responses may show it: the stored token hash
// is never exposed, and the plaintext token is never a field of the
// deployment object itself — deploy returns it once, separately, as
// the top-level authToken field (audit Area 5, F11).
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

// Runtime errors carry an HTTP status (400 bad request, 503 Docker
// unavailable) and, once a Deployment record exists, the record itself
// — the response includes it so the UI can show status 'error' with the
// recorded reason. Error responses never carry a plaintext token: a
// failed deploy's token belongs to no running container, and the next
// successful deploy rotates it and returns the new one once.
function sendServiceError(res, err) {
  const status = err && err.status ? err.status : 500;
  return res.status(status).json({
    error: err && err.message ? err.message : 'Something went wrong. Please try again.',
    deployment: err && err.deployment ? publicDeployment(err.deployment) : undefined,
  });
}

// POST /api/agents/:agentId/deployment — deploy the agent's latest
// successful build, or the build named in { buildId }.
async function deploy(req, res) {
  try {
    const agent = await loadOwnedAgent(req, res);
    if (!agent) return;
    let build = null;
    const buildId = req.body && req.body.buildId;
    if (buildId) {
      build = await Build.findOne({
        _id: buildId,
        agent: agent._id,
        owner: req.user._id,
      });
      if (!build) return res.status(404).json({ error: 'Build not found' });
    } else {
      build = await Build.findOne({ agent: agent._id, status: 'succeeded' }).sort({
        createdAt: -1,
      });
      if (!build) {
        return res
          .status(400)
          .json({ error: 'This agent has no successful build to deploy yet.' });
      }
    }
    const deployment = await runtime.deploy({ agent, build, ownerId: req.user._id });
    await audit.record({
      owner: req.user._id,
      action: 'deployment.deployed',
      targetType: 'deployment',
      targetId: String(deployment._id),
      agent: agent._id,
      summary: `Deployed agent ${agent.name} (build ${build._id})`,
      metadata: { buildId: String(build._id), hostPort: deployment.hostPort },
    });
    // The plaintext auth token is returned exactly once, here, as
    // authToken (audit Area 5, F11). Every deploy — including a
    // re-deploy — generates a NEW token, so a re-deploy response
    // carries a new value and the old token stops working. No later
    // read (GET deployment, start/stop/restart, logs) returns it;
    // only its hash is stored on the record.
    const authToken = deployment.authToken || null;
    return res.status(201).json({ deployment: publicDeployment(deployment), authToken });
  } catch (err) {
    return sendServiceError(res, err);
  }
}

// GET /api/agents/:agentId/deployment — the agent's deployment (or
// null), with its status synced against the container's real state.
async function getDeployment(req, res, next) {
  try {
    const agent = await loadOwnedAgent(req, res);
    if (!agent) return;
    let deployment = await Deployment.findOne({ agent: agent._id });
    if (deployment) {
      deployment = await runtime.syncStatus(deployment);
    }
    return res.json({ deployment: deployment ? publicDeployment(deployment) : null });
  } catch (err) {
    return next(err);
  }
}

async function agentNameFor(deployment) {
  try {
    const agent = await Agent.findById(deployment.agent);
    return agent ? agent.name : String(deployment.agent);
  } catch (_) {
    return String(deployment.agent);
  }
}

async function recordDeploymentAction(req, deployment, action, verb) {
  const name = await agentNameFor(deployment);
  await audit.record({
    owner: req.user._id,
    action,
    targetType: 'deployment',
    targetId: String(deployment._id),
    agent: deployment.agent,
    summary: `${verb} deployment for agent ${name}`,
    metadata: {},
  });
}

async function startDeployment(req, res) {
  try {
    const deployment = await loadDeployment(req, res);
    if (!deployment) return;
    const updated = await runtime.start(deployment);
    await recordDeploymentAction(req, deployment, 'deployment.started', 'Started');
    return res.json({ deployment: publicDeployment(updated) });
  } catch (err) {
    return sendServiceError(res, err);
  }
}

async function stopDeployment(req, res) {
  try {
    const deployment = await loadDeployment(req, res);
    if (!deployment) return;
    const updated = await runtime.stop(deployment);
    await recordDeploymentAction(req, deployment, 'deployment.stopped', 'Stopped');
    return res.json({ deployment: publicDeployment(updated) });
  } catch (err) {
    return sendServiceError(res, err);
  }
}

async function restartDeployment(req, res) {
  try {
    const deployment = await loadDeployment(req, res);
    if (!deployment) return;
    const updated = await runtime.restart(deployment);
    await recordDeploymentAction(req, deployment, 'deployment.restarted', 'Restarted');
    return res.json({ deployment: publicDeployment(updated) });
  } catch (err) {
    return sendServiceError(res, err);
  }
}

// DELETE /api/agents/:agentId/deployment — remove the container. The
// record stays with status 'removed'.
async function undeploy(req, res) {
  try {
    const deployment = await loadDeployment(req, res);
    if (!deployment) return;
    const updated = await runtime.remove(deployment);
    await recordDeploymentAction(req, deployment, 'deployment.removed', 'Removed');
    return res.json({ deployment: publicDeployment(updated) });
  } catch (err) {
    return sendServiceError(res, err);
  }
}

// GET /api/agents/:agentId/deployment/logs?tail=200 — plain-text logs.
async function getLogs(req, res) {
  try {
    const deployment = await loadDeployment(req, res);
    if (!deployment) return;
    const tail = req.query && req.query.tail ? Number(req.query.tail) : 200;
    const logs = await runtime.getLogs(deployment, { tail });
    return res.json({ logs });
  } catch (err) {
    return sendServiceError(res, err);
  }
}

module.exports = {
  deploy,
  getDeployment,
  startDeployment,
  stopDeployment,
  restartDeployment,
  undeploy,
  getLogs,
};
