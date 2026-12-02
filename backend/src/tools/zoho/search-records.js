// Zoho CRM — Search records. Self-contained: only uses Node's built-in
// global fetch + zod — no extra SDK. Copyable verbatim into a generated
// agent project — no Nexora backend imports, no sibling tool files.
// Credentials are passed in by the caller (from the secrets store); this
// file never reads process.env and never hardcodes a key.
//
// Expected credentials: { accessToken, domain? } (accessToken = Zoho OAuth
// access token; domain = the Zoho datacenter suffix — com, eu, in, com.au
// or jp — defaults to com).
const { z } = require('zod');

function getCredentials(credentials) {
  const { accessToken, domain } = credentials || {};
  if (!accessToken) {
    throw new Error('zoho: credentials are required (accessToken)');
  }
  return { accessToken, domain: domain || 'com' };
}

module.exports = {
  toolkit: 'zoho',
  name: 'Search records',
  write: false,
  description: 'Searches records in a Zoho CRM module using a criteria expression.',
  input: z.object({
    module: z.string().min(1, 'A module name is required'),
    criteria: z.string().min(1, 'Search criteria are required'),
  }),
  run: async (credentials, input) => {
    const { accessToken, domain } = getCredentials(credentials);
    const base = `https://www.zohoapis.${domain}/crm/v2`;
    const res = await fetch(
      `${base}/${encodeURIComponent(input.module)}/search?criteria=${encodeURIComponent(input.criteria)}`,
      {
        headers: { Authorization: `Zoho-oauthtoken ${accessToken}` },
      }
    );
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`zoho: search records failed (${res.status}): ${(data && data.message) || 'unknown error'}`);
    }
    const records = (data && data.data) || [];
    return { records, count: records.length };
  },
};
