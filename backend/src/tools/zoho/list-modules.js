// Zoho CRM — List modules. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'List modules',
  write: false,
  description: 'Lists the modules available in the Zoho CRM org.',
  input: z.object({}),
  run: async (credentials) => {
    const { accessToken, domain } = getCredentials(credentials);
    const base = `https://www.zohoapis.${domain}/crm/v2`;
    const res = await fetch(`${base}/settings/modules`, { headers: { Authorization: `Zoho-oauthtoken ${accessToken}` }, });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw zohoError('list modules', res, data);
    const modules = ((data && data.modules) || []).map((m) => ({ apiName: m.api_name || null, moduleName: m.module_name || null }));
    return { modules, count: modules.length };
  },
};
