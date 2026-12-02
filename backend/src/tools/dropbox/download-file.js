// Dropbox — Download file. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Download file',
  write: false,
  description: 'Downloads a file from Dropbox and returns its contents as base64.',
  input: z.object({
    path: z.string().min(1, 'A file path is required'),
  }),
  run: async (credentials, input) => {
    const { accessToken } = getCredentials(credentials);
    const res = await fetch('https://content.dropboxapi.com/2/files/download', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Dropbox-API-Arg': JSON.stringify({ path: input.path }),
      },
    });
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      throw new Error(`dropbox: download file failed (${res.status}): ${(data && data.error_summary) || 'unknown error'}`);
    }
    let meta = {};
    try {
      meta = JSON.parse(res.headers.get('dropbox-api-result') || '{}');
    } catch {
      meta = {};
    }
    const buffer = Buffer.from(await res.arrayBuffer());
    return {
      name: meta.name || null,
      size: meta.size || buffer.length,
      contentBase64: buffer.toString('base64'),
    };
  },
};
