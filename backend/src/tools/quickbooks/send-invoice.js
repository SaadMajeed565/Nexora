// QuickBooks — Send invoice. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { accessToken, realmId, sandbox } (sandbox optional boolean; realmId = QuickBooks company ID, accessToken = OAuth2 access token).
const { z } = require('zod');

function getCredentials(credentials) {
  const { accessToken, realmId, sandbox } = credentials || {};
  if (!accessToken || !realmId) {
    throw new Error('quickbooks: credentials are required (accessToken, realmId)');
  }
  const base = sandbox ? 'https://sandbox-quickbooks.api.intuit.com' : 'https://quickbooks.api.intuit.com';
  return { accessToken, realmId, base };
}

function qbError(action, res, data) {
  const fault = data && data.Fault && data.Fault.Error && data.Fault.Error[0];
  return new Error(`quickbooks: ${action} failed (${res.status}): ${(fault && (fault.Detail || fault.Message)) || 'unknown error'}`);
}

function qbHeaders(accessToken) {
  return {
    Authorization: `Bearer ${accessToken}`,
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
}

module.exports = {
  toolkit: 'quickbooks',
  name: 'Send invoice',
  write: true,
  description: 'Emails a QuickBooks invoice to its customer.',
  input: z.object({
    invoiceId: z.string().min(1, 'An invoice ID is required'),
        email: z.string().email().optional(),
  }),
  run: async (credentials, input) => {
    const { accessToken, realmId, base } = getCredentials(credentials);
    const res = await fetch(`${base}/v3/company/${realmId}/invoice/${encodeURIComponent(input.invoiceId)}/send${input.email ? `?sendTo=${encodeURIComponent(input.email)}` : ''}`, { method: 'POST', headers: { ...qbHeaders(accessToken), 'Content-Type': 'application/octet-stream' }, });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw qbError('send invoice', res, data);
    const inv = data.Invoice || {};
    return { id: inv.Id || input.invoiceId, emailStatus: inv.EmailStatus || null };
  },
};
