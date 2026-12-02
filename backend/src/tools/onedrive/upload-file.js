// OneDrive — Upload file. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { accessToken } (accessToken = Microsoft Graph access token).
const { z } = require('zod');

function getCredentials(credentials) {
  const { accessToken } = credentials || {};
  if (!accessToken) {
    throw new Error('onedrive: credentials are required (accessToken)');
  }
  return { accessToken };
}

module.exports = {
  toolkit: 'onedrive',
  name: 'Upload file',
  write: true,
  description: 'Uploads a file (base64 content) to OneDrive at the given path.',
  input: z.object({
    path: z.string().min(1, 'A destination path is required'),
    contentBase64: z.string().min(1, 'File content (base64) is required'),
  }),
  run: async (credentials, input) => {
    const { accessToken } = getCredentials(credentials);
    const res = await fetch(`https://graph.microsoft.com/v1.0/me/drive/root:/${encodeURIComponent(input.path)}:/content`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/octet-stream',
      },
      body: Buffer.from(input.contentBase64, 'base64'),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`onedrive: upload file failed (${res.status}): ${(data && data.error && data.error.message) || 'unknown error'}`);
    }
    return {
      id: data.id,
      name: data.name,
      size: data.size || null,
    };
  },
};
