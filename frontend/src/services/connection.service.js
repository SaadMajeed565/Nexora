import api from './api';

export async function getConnections() {
  const { data } = await api.get('/connections');
  return data;
}

export async function connectToolkit(toolkit, credentials) {
  const { data } = await api.post(`/connections/${toolkit}`, { credentials });
  return data;
}

export async function disconnectToolkit(toolkit) {
  const { data } = await api.delete(`/connections/${toolkit}`);
  return data;
}
