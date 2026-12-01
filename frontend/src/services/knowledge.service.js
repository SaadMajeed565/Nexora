import api from './api';

// Knowledge base documents for one agent (Phase 2E). Uploads go as
// multipart form data under the field name 'file'; the backend chunks
// and embeds the text so the agent's chats can answer from it.

export async function uploadDocument(agentId, file) {
  const form = new FormData();
  form.append('file', file);
  const { data } = await api.post(`/agents/${agentId}/knowledge`, form, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return data.document;
}

export async function listDocuments(agentId) {
  const { data } = await api.get(`/agents/${agentId}/knowledge`);
  return data.documents || [];
}

export async function deleteDocument(agentId, docId) {
  const { data } = await api.delete(`/agents/${agentId}/knowledge/${docId}`);
  return data;
}
