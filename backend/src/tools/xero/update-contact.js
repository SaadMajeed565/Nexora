// Xero — Update contact. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Update contact',
  write: true,
  description: 'Updates a Xero contact (name, email).',
  input: z.object({
    contactId: z.string().min(1, 'A contact ID is required'),
        name: z.string().optional(),
        email: z.string().email().optional(),
  }),
  run: async (credentials, input) => {
    const { accessToken, tenantId, base } = getCredentials(credentials);
    const res = await fetch(`${base}/Contacts`, { method: 'POST', headers: xeroHeaders(accessToken, tenantId), body: JSON.stringify({ Contacts: [{ ContactID: input.contactId, ...(input.name ? { Name: input.name } : {}), ...(input.email ? { EmailAddress: input.email } : {}) }] }), });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw xeroError('update contact', res, data);
    const c = (data.Contacts && data.Contacts[0]) || {};
    return { id: c.ContactID || input.contactId, name: c.Name || null };
  },
};
