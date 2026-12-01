// Governance — per-agent controls over which toolkits chat may use
// and how write tools are handled.
//
// Stored on the Agent document as `governance`. Legacy / sparse
// records may have no governance at all, or a partial one, so every
// read goes through getGovernance which applies defaults defensively.

const WRITE_POLICIES = ['allow', 'confirm', 'deny'];

function badRequest(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}

// Return governance for an agent with defaults applied when the
// stored value is missing or partial.
function getGovernance(agent) {
  const stored = (agent && agent.governance) || {};
  const disabledToolkits = Array.isArray(stored.disabledToolkits)
    ? [...stored.disabledToolkits]
    : [];
  const writePolicy = WRITE_POLICIES.includes(stored.writePolicy)
    ? stored.writePolicy
    : 'allow';
  return { disabledToolkits, writePolicy };
}

// The agent's own toolkits, derived from its tools list.
function getAgentToolkits(agent) {
  return [
    ...new Set(((agent && agent.tools) || []).map((t) => t.toolkit).filter(Boolean)),
  ];
}

// Validate a governance update payload against the agent.
// Returns the normalised { disabledToolkits, writePolicy }.
// Throws a status-400 error on invalid input.
function validateGovernanceUpdate(agent, payload) {
  if (!payload || typeof payload !== 'object') {
    throw badRequest('Governance payload is required.');
  }

  const { disabledToolkits, writePolicy } = payload;

  if (!WRITE_POLICIES.includes(writePolicy)) {
    throw badRequest(
      `writePolicy must be one of: ${WRITE_POLICIES.join(', ')}.`
    );
  }

  if (!Array.isArray(disabledToolkits)) {
    throw badRequest('disabledToolkits must be an array of strings.');
  }

  for (const entry of disabledToolkits) {
    if (typeof entry !== 'string') {
      throw badRequest('disabledToolkits must be an array of strings.');
    }
  }

  // Deduplicate, preserving order.
  const deduped = [...new Set(disabledToolkits)];

  // Every entry must be one of the agent's OWN toolkits.
  const ownToolkits = new Set(getAgentToolkits(agent));
  for (const toolkit of deduped) {
    if (!ownToolkits.has(toolkit)) {
      throw badRequest(
        `Toolkit "${toolkit}" is not one of this agent's toolkits.`
      );
    }
  }

  return { disabledToolkits: deduped, writePolicy };
}

// Validate, apply, and persist a governance update on the agent.
// Returns the normalised governance.
async function updateGovernance(agent, payload) {
  const validated = validateGovernanceUpdate(agent, payload);
  agent.governance = validated;
  await agent.save();
  return validated;
}

module.exports = {
  getGovernance,
  getAgentToolkits,
  validateGovernanceUpdate,
  updateGovernance,
  WRITE_POLICIES,
};
