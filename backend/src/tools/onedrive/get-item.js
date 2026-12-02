// OneDrive — Get item. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Get item',
  write: false,
  description: 'Gets metadata for one OneDrive file or folder.',
  input: z.object({
    itemId: z.string().min(1, 'An item ID is required'),
  }),
  run: async (credentials, input) => {
    const { accessToken } = getCredentials(credentials);
    const res = await fetch(`https://graph.microsoft.com/v1.0/me/drive/items/${input.itemId}`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`onedrive: get item failed (${res.status}): ${(data && data.error && data.error.message) || 'unknown error'}`);
    }
    return {
      id: data.id,
      name: data.name,
      size: data.size || 0,
      isFolder: Boolean(data.folder),
      mimeType: (data.file && data.file.mimeType) || null,
      webUrl: data.webUrl || null,
      modifiedAt: data.lastModifiedDateTime || null,
    };
  },
};
