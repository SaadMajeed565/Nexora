// OneDrive — Search files. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Search files',
  write: false,
  description: 'Searches OneDrive files and folders by a text query.',
  input: z.object({
    query: z.string().min(1, 'A search query is required'),
    limit: z.number().int().min(1).max(100).optional().default(20),
  }),
  run: async (credentials, input) => {
    const { accessToken } = getCredentials(credentials);
    // The query sits inside single quotes in the OData function call, so
    // an apostrophe in the query must be escaped by doubling it ('')
    // before URL-encoding — encodeURIComponent alone leaves ' as-is.
    const escapedQuery = input.query.replace(/'/g, "''");
    const url = `https://graph.microsoft.com/v1.0/me/drive/root/search(q='${encodeURIComponent(escapedQuery)}')?$top=${input.limit}`;
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`onedrive: search files failed (${res.status}): ${(data && data.error && data.error.message) || 'unknown error'}`);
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
