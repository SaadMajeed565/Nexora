// Todoist — List projects. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { apiToken } (apiToken = Todoist API token).
const { z } = require('zod');

const BASE_URL = 'https://api.todoist.com/rest/v2';

function getCredentials(credentials) {
  const { apiToken } = credentials || {};
  if (!apiToken) {
    throw new Error('todoist: credentials are required (apiToken)');
  }
  return { apiToken };
}

module.exports = {
  toolkit: 'todoist',
  name: 'List projects',
  description: 'Lists Todoist projects.',
  input: z.object({}),
  run: async (credentials) => {
    const { apiToken } = getCredentials(credentials);
    const res = await fetch(`${BASE_URL}/projects`, {
      headers: { Authorization: `Bearer ${apiToken}` },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(
        `todoist: list projects failed (${res.status}): ${(data && (data.error || data.message)) || res.statusText || 'unknown error'}`
      );
    }
    const projects = (Array.isArray(data) ? data : []).map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color || null,
    }));
    return { projects, count: projects.length };
  },
};
