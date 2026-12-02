// Dropbox — Move file. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Move file',
  write: true,
  description: 'Moves a file or folder in Dropbox to a new path (also used to rename).',
  input: z.object({
    fromPath: z.string().min(1, 'A source path is required'),
    toPath: z.string().min(1, 'A destination path is required'),
  }),
  run: async (credentials, input) => {
    const { accessToken } = getCredentials(credentials);
    const res = await fetch('https://api.dropboxapi.com/2/files/move_v2', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ from_path: input.fromPath, to_path: input.toPath, autorename: false }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`dropbox: move file failed (${res.status}): ${(data && data.error_summary) || 'unknown error'}`);
    }
    const meta = (data && data.metadata) || {};
    return { name: meta.name || null, path: meta.path_display || input.toPath };
  },
};
