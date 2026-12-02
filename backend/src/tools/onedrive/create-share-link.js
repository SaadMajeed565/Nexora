// OneDrive — Create share link. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Create share link',
  write: true,
  description: 'Creates a view-only sharing link for a OneDrive file or folder.',
  input: z.object({
    itemId: z.string().min(1, 'An item ID is required'),
    scope: z.enum(['anonymous', 'organization']).optional().default('anonymous'),
  }),
  run: async (credentials, input) => {
    const { accessToken } = getCredentials(credentials);
    const res = await fetch(`https://graph.microsoft.com/v1.0/me/drive/items/${input.itemId}/createLink`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ type: 'view', scope: input.scope }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`onedrive: create share link failed (${res.status}): ${(data && data.error && data.error.message) || 'unknown error'}`);
    }
    return { id: data.id || input.itemId, url: (data.link && data.link.webUrl) || null };
  },
};
