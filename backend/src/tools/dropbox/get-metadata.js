// Dropbox — Get metadata. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Get metadata',
  write: false,
  description: 'Gets metadata for a Dropbox file or folder.',
  input: z.object({
    path: z.string().min(1, 'A file or folder path is required'),
  }),
  run: async (credentials, input) => {
    const { accessToken } = getCredentials(credentials);
    const res = await fetch('https://api.dropboxapi.com/2/files/get_metadata', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ path: input.path, include_media_info: false, include_deleted: false }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`dropbox: get metadata failed (${res.status}): ${(data && data.error_summary) || 'unknown error'}`);
    }
    return {
      name: data.name || null,
      path: data.path_display || input.path,
      type: data['.tag'] || null,
      size: data.size || null,
      modifiedAt: data.server_modified || data.client_modified || null,
    };
  },
};
