import api from './api';

export async function getVersions(agentId) {
  const { data } = await api.get(`/agents/${agentId}/versions`);
  return { versions: data.versions || [], activeBuildId: data.activeBuildId || null };
}

// Roll the agent back to one of its versions (a successful build).
// When Docker is unavailable the backend returns HTTP 503 with
// { error, deployment } — the deployment points at the target build
// with status 'error'. Mirrors deployAgent: rethrow as an Error whose
// .deployment property holds that deployment, so the panel can show
// both the recorded state and the reason. Normal failures rethrow
// unchanged.
export async function rollbackAgent(agentId, buildId) {
  try {
    const { data } = await api.post(`/agents/${agentId}/rollback`, { buildId });
    return {
      deployment: data.deployment,
      versions: data.versions || [],
      activeBuildId: data.activeBuildId || null,
    };
  } catch (err) {
    const deployment = err.response?.data?.deployment;
    if (deployment) {
      const wrapped = new Error(err.response.data.error || err.message || 'Could not roll back the agent.');
      wrapped.deployment = deployment;
      wrapped.response = err.response;
      throw wrapped;
    }
    throw err;
  }
}

export async function getBuildLogs(agentId) {
  const { data } = await api.get(`/agents/${agentId}/logs`, { params: { source: 'build' } });
  return data.builds || [];
}

export async function getRuntimeLogs(agentId, tail = 200) {
  const { data } = await api.get(`/agents/${agentId}/logs`, { params: { source: 'runtime', tail } });
  return data.logs;
}
