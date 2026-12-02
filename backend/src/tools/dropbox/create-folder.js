// Dropbox — Create folder. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Create folder',
  write: true,
  description: 'Creates a folder in Dropbox.',
  input: z.object({
    path: z.string().min(1, 'A folder path is required'),
  }),
  run: async (credentials, input) => {
    const { accessToken } = getCredentials(credentials);
    const res = await fetch('https://api.dropboxapi.com/2/files/create_folder_v2', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ path: input.path, autorename: false }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`dropbox: create folder failed (${res.status}): ${(data && data.error_summary) || 'unknown error'}`);
    }
    const meta = (data && data.metadata) || {};
    return { id: meta.id || null, name: meta.name || null, path: meta.path_display || input.path };
  },
};
