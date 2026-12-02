// OneDrive — List files. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'List files',
  write: false,
  description: 'Lists files in OneDrive (the root folder, or a given folder).',
  input: z.object({
    folderId: z.string().optional(),
    limit: z.number().int().min(1).max(100).default(20),
  }),
  run: async (credentials, input) => {
    const { accessToken } = getCredentials(credentials);
    const limit = input.limit ?? 20;
    const base = 'https://graph.microsoft.com/v1.0/me/drive';
    const url = input.folderId
      ? `${base}/items/${input.folderId}/children?$top=${limit}`
      : `${base}/root/children?$top=${limit}`;
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`onedrive: list files failed (${res.status}): ${(data && data.error && data.error.message) || 'unknown error'}`);
    }
    const files = (data.value || []).map((f) => ({
      id: f.id,
      name: f.name,
      size: f.size || 0,
      isFolder: Boolean(f.folder),
    }));
    return { files, count: files.length };
  },
};
