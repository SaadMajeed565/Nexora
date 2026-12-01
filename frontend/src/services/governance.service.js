import api from './api';

export async function getGovernance(agentId) {
  const { data } = await api.get(`/agents/${agentId}/governance`);
  return {
    governance: data.governance || { disabledToolkits: [], writePolicy: 'allow' },
    toolkits: data.toolkits || [],
  };
}

export async function updateGovernance(agentId, payload) {
  const { data } = await api.put(`/agents/${agentId}/governance`, payload);
  return {
    governance: data.governance || { disabledToolkits: [], writePolicy: 'allow' },
    toolkits: data.toolkits || [],
  };
}
