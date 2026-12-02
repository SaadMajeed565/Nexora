// QuickBooks — Get customer. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Get customer',
  write: false,
  description: 'Fetches one QuickBooks customer by ID.',
  input: z.object({
    customerId: z.string().min(1, 'A customer ID is required'),
  }),
  run: async (credentials, input) => {
    const { accessToken, realmId, base } = getCredentials(credentials);
    const res = await fetch(`${base}/v3/company/${realmId}/customer/${encodeURIComponent(input.customerId)}`, { headers: qbHeaders(accessToken), });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw qbError('get customer', res, data);
    const c = data.Customer || {};
    return { id: c.Id, displayName: c.DisplayName || null, email: c.PrimaryEmailAddr ? c.PrimaryEmailAddr.Address : null, balance: c.Balance != null ? c.Balance : null };
  },
};
