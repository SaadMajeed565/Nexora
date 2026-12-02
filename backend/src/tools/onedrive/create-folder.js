// OneDrive — Create folder. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Create folder',
  write: true,
  description: 'Creates a folder in OneDrive (in the root, or inside a given folder).',
  input: z.object({
    name: z.string().min(1, 'A folder name is required'),
    parentId: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const { accessToken } = getCredentials(credentials);
    const base = 'https://graph.microsoft.com/v1.0/me/drive';
    const url = input.parentId
      ? `${base}/items/${input.parentId}/children`
      : `${base}/root/children`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: input.name,
        folder: {},
        '@microsoft.graph.conflictBehavior': 'fail',
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`onedrive: create folder failed (${res.status}): ${(data && data.error && data.error.message) || 'unknown error'}`);
    }
    return { id: data.id, name: data.name };
  },
};
