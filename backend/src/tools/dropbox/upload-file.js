// Dropbox — Upload file. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Upload file',
  write: true,
  description: 'Uploads a file (base64 content) to Dropbox, overwriting any existing file at the path.',
  input: z.object({
    path: z.string().min(1, 'A destination path is required'),
    contentBase64: z.string().min(1, 'File content (base64) is required'),
  }),
  run: async (credentials, input) => {
    const { accessToken } = getCredentials(credentials);
    const res = await fetch('https://content.dropboxapi.com/2/files/upload', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Dropbox-API-Arg': JSON.stringify({ path: input.path, mode: 'overwrite', mute: true }),
        'Content-Type': 'application/octet-stream',
      },
      body: Buffer.from(input.contentBase64, 'base64'),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`dropbox: upload file failed (${res.status}): ${(data && data.error_summary) || 'unknown error'}`);
    }
    return {
      id: data.id || null,
      name: data.name,
      path: data.path_display || null,
      size: data.size || null,
    };
  },
};
