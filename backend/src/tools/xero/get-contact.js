// Xero — Get contact. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { accessToken, tenantId } (tenantId = Xero organisation ID, accessToken = OAuth2 access token).
const { z } = require('zod');

function getCredentials(credentials) {
  const { accessToken, tenantId } = credentials || {};
  if (!accessToken || !tenantId) {
    throw new Error('xero: credentials are required (accessToken, tenantId)');
  }
  return { accessToken, tenantId, base: 'https://api.xero.com/api.xro/2.0' };
}

function xeroError(action, res, data) {
  return new Error(`xero: ${action} failed (${res.status}): ${(data && (data.Detail || data.Message || data.Title)) || 'unknown error'}`);
}

function xeroHeaders(accessToken, tenantId) {
  return {
    Authorization: `Bearer ${accessToken}`,
    'Xero-tenant-id': tenantId,
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
}

module.exports = {
  toolkit: 'xero',
  name: 'Get contact',
  write: false,
  description: 'Fetches one Xero contact by ID.',
  input: z.object({
    contactId: z.string().min(1, 'A contact ID is required'),
  }),
  run: async (credentials, input) => {
    const { accessToken, tenantId, base } = getCredentials(credentials);
    const res = await fetch(`${base}/Contacts/${encodeURIComponent(input.contactId)}`, { headers: xeroHeaders(accessToken, tenantId), });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw xeroError('get contact', res, data);
    const c = (data.Contacts && data.Contacts[0]) || {};
    return { id: c.ContactID, name: c.Name || null, email: c.EmailAddress || null, status: c.ContactStatus || null };
  },
};
