import api from './api';

export async function getDeployment(agentId) {
  const { data } = await api.get(`/agents/${agentId}/deployment`);
  return data.deployment;
}

// Deploy (or re-deploy) the agent. When Docker is unavailable the backend
// returns HTTP 503 with { error, deployment } — the deployment carries
// status 'error' and lastError. Choice: rethrow as an Error whose
// .deployment property holds that deployment (and whose .message is the
// backend error), so the panel can both set the deployment state and show
// the error. Normal failures rethrow unchanged.
export async function deployAgent(agentId, buildId) {
  try {
    const body = buildId ? { buildId } : {};
    const { data } = await api.post(`/agents/${agentId}/deployment`, body);
    return data.deployment;
  } catch (err) {
    const deployment = err.response?.data?.deployment;
    if (deployment) {
      const wrapped = new Error(err.response.data.error || err.message || 'Could not deploy the agent.');
      wrapped.deployment = deployment;
      wrapped.response = err.response;
      throw wrapped;
    }
    throw err;
  }
}

export async function startDeployment(agentId) {
  const { data } = await api.post(`/agents/${agentId}/deployment/start`);
  return data.deployment;
}

export async function stopDeployment(agentId) {
  const { data } = await api.post(`/agents/${agentId}/deployment/stop`);
  return data.deployment;
}

export async function restartDeployment(agentId) {
  const { data } = await api.post(`/agents/${agentId}/deployment/restart`);
  return data.deployment;
}

export async function undeployAgent(agentId) {
  const { data } = await api.delete(`/agents/${agentId}/deployment`);
  return data.deployment;
}

export async function getDeploymentLogs(agentId, tail = 200) {
  const { data } = await api.get(`/agents/${agentId}/deployment/logs`, { params: { tail } });
  return data.logs;
}
