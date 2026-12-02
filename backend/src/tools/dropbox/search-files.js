// Dropbox — Search files. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Search files',
  write: false,
  description: 'Searches Dropbox files and folders by name or content keywords.',
  input: z.object({
    query: z.string().min(1, 'A search query is required'),
    path: z.string().optional(),
    limit: z.number().int().min(1).max(100).optional().default(20),
  }),
  run: async (credentials, input) => {
    const { accessToken } = getCredentials(credentials);
    const res = await fetch('https://api.dropboxapi.com/2/files/search_v2', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        query: input.query,
        options: {
          ...(input.path ? { path: input.path } : {}),
          max_results: input.limit,
        },
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`dropbox: search files failed (${res.status}): ${(data && data.error_summary) || 'unknown error'}`);
    }
    const files = (data.matches || []).map((m) => {
      const meta = (m.metadata && m.metadata.metadata) || {};
      return {
        name: meta.name || null,
        path: meta.path_display || meta.path_lower || null,
        type: meta['.tag'] || null,
      };
    });
    return { files, count: files.length };
  },
};
