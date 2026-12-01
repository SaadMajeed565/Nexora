import api from './api';
import { listUserAgents } from './library.service';

export async function listAuditLogs({ agentId, action, limit = 50, offset = 0 } = {}) {
  const params = { limit, offset };
  if (agentId) params.agentId = agentId;
  if (action) params.action = action;
  const { data } = await api.get('/audit-logs', { params });
  return data;
}

export async function listAgentsForFilter() {
  return listUserAgents();
}

export { listUserAgents };
