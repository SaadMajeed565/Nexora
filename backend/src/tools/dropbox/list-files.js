// Dropbox — List files. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { accessToken } (accessToken = Dropbox access token).
const { z } = require('zod');

function getCredentials(credentials) {
  const { accessToken } = credentials || {};
  if (!accessToken) {
    throw new Error('dropbox: credentials are required (accessToken)');
  }
  return { accessToken };
}

module.exports = {
  toolkit: 'dropbox',
  name: 'List files',
  write: false,
  description: 'Lists files and folders in a Dropbox folder.',
  input: z.object({
    path: z.string().default(''),
    limit: z.number().int().min(1).max(100).default(20),
  }),
  run: async (credentials, input) => {
    const { accessToken } = getCredentials(credentials);
    const res = await fetch('https://api.dropboxapi.com/2/files/list_folder', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        path: input.path || '',
        limit: input.limit ?? 20,
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`dropbox: list files failed (${res.status}): ${(data && data.error_summary) || 'unknown error'}`);
    }
    const files = (data.entries || []).map((e) => ({
      name: e.name,
      path: e.path_display || e.path_lower || null,
      type: e['.tag'] || null,
    }));
    return { files, count: files.length };
  },
};
