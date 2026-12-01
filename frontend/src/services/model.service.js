import api from './api';

function shape(data) {
  return {
    model: data.model || '',
    resolvedModel: data.resolvedModel || '',
    options: data.options || [],
    routes: data.routes || {},
  };
}

export async function getAgentModel(agentId) {
  const { data } = await api.get(`/agents/${agentId}/model`);
  return shape(data);
}

export async function setAgentModel(agentId, model) {
  const { data } = await api.put(`/agents/${agentId}/model`, { model });
  return shape(data);
}
