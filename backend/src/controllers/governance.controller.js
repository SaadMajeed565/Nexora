const Agent = require('../models/Agent');
const governanceService = require('../services/governance.service');

// Audit is created by a parallel workstream; require defensively so
// governance works even if the file lands later. The contract is
// record({ owner, action, targetType, targetId, agent, summary,
// metadata }) → Promise that NEVER throws.
let auditRecord = null;
try {
  ({ record: auditRecord } = require('../services/audit.service'));
} catch (err) {
  auditRecord = null;
}

async function recordAudit(entry) {
  if (!auditRecord) return;
  try {
    await auditRecord(entry);
  } catch (err) {
    // Audit must never break the governance flow.
  }
}

// Governance belongs to the agent's owner, and to everyone else it
// is invisible: a missing, prebuilt, or foreign agent is the same
// 404, exactly like the agent does not exist (version.controller's
// rule).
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

// GET /api/agents/:agentId/governance
async function getGovernanceHandler(req, res) {
  try {
    const agent = await loadOwnedAgent(req, res);
    if (!agent) return;
    const governance = governanceService.getGovernance(agent);
    const toolkits = governanceService.getAgentToolkits(agent);
    return res.json({ governance, toolkits });
  } catch (err) {
    return sendServiceError(res, err);
  }
}

// PUT /api/agents/:agentId/governance { disabledToolkits, writePolicy }
async function updateGovernanceHandler(req, res) {
  try {
    const agent = await loadOwnedAgent(req, res);
    if (!agent) return;
    const payload = req.body || {};
    const governance = await governanceService.updateGovernance(agent, {
      disabledToolkits: payload.disabledToolkits,
      writePolicy: payload.writePolicy,
    });
    await recordAudit({
      owner: req.user._id,
      action: 'governance.updated',
      targetType: 'governance',
      targetId: agent._id.toString(),
      agent: agent._id,
      summary: `Updated governance for agent ${agent.name}`,
      metadata: {
        disabledToolkits: governance.disabledToolkits,
        writePolicy: governance.writePolicy,
      },
    });
    const toolkits = governanceService.getAgentToolkits(agent);
    return res.json({ governance, toolkits });
  } catch (err) {
    return sendServiceError(res, err);
  }
}

module.exports = { getGovernance: getGovernanceHandler, updateGovernance: updateGovernanceHandler, loadOwnedAgent };
