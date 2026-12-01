import api from './api';

export async function startBuild(agentId) {
  const { data } = await api.post(`/agents/${agentId}/builds`);
  return data.build;
}

export async function listBuilds(agentId) {
  const { data } = await api.get(`/agents/${agentId}/builds`);
  return data.builds;
}

export async function getBuild(buildId) {
  const { data } = await api.get(`/builds/${buildId}`);
  return data.build;
}
