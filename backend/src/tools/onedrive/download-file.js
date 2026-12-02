// OneDrive — Download file. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Download file',
  write: false,
  description: 'Downloads a file from OneDrive and returns its contents as base64.',
  input: z.object({
    itemId: z.string().min(1, 'An item ID is required'),
  }),
  run: async (credentials, input) => {
    const { accessToken } = getCredentials(credentials);
    const res = await fetch(`https://graph.microsoft.com/v1.0/me/drive/items/${input.itemId}/content`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      throw new Error(`onedrive: download file failed (${res.status}): ${(data && data.error && data.error.message) || 'unknown error'}`);
    }
    const buffer = Buffer.from(await res.arrayBuffer());
    return {
      id: input.itemId,
      size: buffer.length,
      contentBase64: buffer.toString('base64'),
    };
  },
};
