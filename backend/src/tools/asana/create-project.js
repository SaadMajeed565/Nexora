// Asana — Create project. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { accessToken } (accessToken = Asana personal access token).
const { z } = require('zod');

const BASE_URL = 'https://app.asana.com/api/1.0';
function getCredentials(credentials) {
  const { accessToken } = credentials || {};
  if (!accessToken) {
    throw new Error('asana: credentials are required (accessToken)');
  }
  return { accessToken };
}

function asanaHeaders(accessToken) {
  return {
    Authorization: 'Bearer ' + accessToken,
    'Content-Type': 'application/json',
  };
}

function asanaError(data) {
  return (data && data.errors && data.errors[0] && data.errors[0].message) || 'unknown error';
}

module.exports = {
  toolkit: 'asana',
  name: 'Create project',
  write: true,
  description: 'Creates an Asana project.',
  input: z.object({
    name: z.string().min(1, 'A project name is required'),
    workspaceId: z.string().optional(),
    teamId: z.string().optional(),
    notes: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const { accessToken } = getCredentials(credentials);
    const res = await fetch(`${BASE_URL}/projects`, {
      method: 'POST',
      headers: asanaHeaders(accessToken),
      body: JSON.stringify({
        data: {
          name: input.name,
          ...(input.workspaceId ? { workspace: input.workspaceId } : {}),
          ...(input.teamId ? { team: input.teamId } : {}),
          ...(input.notes ? { notes: input.notes } : {}),
        },
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`asana: create project failed (${res.status}): ${asanaError(data)}`);
    }
    const p = data.data || {};
    return { gid: p.gid, name: p.name };
  },
};
