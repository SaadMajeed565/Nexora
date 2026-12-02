// Zoho CRM — Update record. Self-contained: only uses Node's built-in global
// fetch + zod — no extra SDK. Copyable verbatim into a generated agent
// project — no Nexora backend imports, no sibling tool files. Credentials
// are passed in by the caller (from the secrets store); this file never
// reads process.env and never hardcodes a key.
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
  name: 'Update record',
  write: true,
  description: 'Updates a record in a Zoho CRM module such as Leads, Contacts or Deals.',
  input: z.object({
    module: z.string().min(1, 'A module name is required'),
    recordId: z.string().min(1, 'A record ID is required'),
    fields: z.record(z.any()),
  }),
  run: async (credentials, input) => {
    const { accessToken, domain } = getCredentials(credentials);
    const base = `https://www.zohoapis.${domain}/crm/v2`;
    const res = await fetch(
      `${base}/${encodeURIComponent(input.module)}/${encodeURIComponent(input.recordId)}`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Zoho-oauthtoken ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ data: [input.fields] }),
      }
    );
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`zoho: update record failed (${res.status}): ${(data && data.message) || 'unknown error'}`);
    }
    const detail = (data && data.data && data.data[0]) || {};
    return {
      id: (detail.details && detail.details.id) || input.recordId,
      status: detail.status || null,
      message: detail.message || null,
    };
  },
};
