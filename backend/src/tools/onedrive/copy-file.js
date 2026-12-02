// OneDrive — Copy file. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Copy file',
  write: true,
  description: 'Starts copying a OneDrive file or folder into a destination folder (Graph copies asynchronously).',
  input: z.object({
    itemId: z.string().min(1, 'An item ID is required'),
    destinationParentId: z.string().min(1, 'A destination folder ID is required'),
    newName: z.string().min(1).optional(),
  }),
  run: async (credentials, input) => {
    const { accessToken } = getCredentials(credentials);
    const res = await fetch(`https://graph.microsoft.com/v1.0/me/drive/items/${input.itemId}/copy`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        parentReference: { id: input.destinationParentId },
        ...(input.newName ? { name: input.newName } : {}),
      }),
    });
    if (!res.ok && res.status !== 202) {
      const data = await res.json().catch(() => null);
      throw new Error(`onedrive: copy file failed (${res.status}): ${(data && data.error && data.error.message) || 'unknown error'}`);
    }
    // Graph answers 202 Accepted with a Location monitor URL, no body:
    // the copy finishes asynchronously on the server.
    return {
      accepted: true,
      status: res.status,
      monitorUrl: res.headers && typeof res.headers.get === 'function' ? res.headers.get('location') : null,
    };
  },
};
