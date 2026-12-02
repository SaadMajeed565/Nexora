// Zoho CRM — Get current user. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { accessToken, domain? } (accessToken = Zoho OAuth access token; domain = the Zoho datacenter suffix — com, eu, in, com.au or jp — defaults to com).
const { z } = require('zod');

function getCredentials(credentials) {
  const { accessToken, domain } = credentials || {};
  if (!accessToken) {
    throw new Error('zoho: credentials are required (accessToken)');
  }
  return { accessToken, domain: domain || 'com' };
}

function zohoError(action, res, data) {
  return new Error(`zoho: ${action} failed (${res.status}): ${(data && data.message) || 'unknown error'}`);
}

module.exports = {
  toolkit: 'zoho',
  name: 'Get current user',
  write: false,
  description: 'Fetches the Zoho CRM user the access token belongs to.',
  input: z.object({}),
  run: async (credentials) => {
    const { accessToken, domain } = getCredentials(credentials);
    const base = `https://www.zohoapis.${domain}/crm/v2`;
    const res = await fetch(`${base}/users?type=CurrentUser`, { headers: { Authorization: `Zoho-oauthtoken ${accessToken}` }, });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw zohoError('get current user', res, data);
    const user = (data && data.users && data.users[0]) || {};
    return { id: user.id || null, name: user.full_name || null, email: user.email || null };
  },
};
