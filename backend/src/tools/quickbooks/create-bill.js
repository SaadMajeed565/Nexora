// QuickBooks — Create bill. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Create bill',
  write: true,
  description: 'Creates a vendor bill in QuickBooks with one account line.',
  input: z.object({
    vendorId: z.string().min(1, 'A vendor ID is required'),
        amount: z.number().positive('Amount must be positive'),
        accountId: z.string().min(1, 'An expense account ID is required'),
        description: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const { accessToken, realmId, base } = getCredentials(credentials);
    const res = await fetch(`${base}/v3/company/${realmId}/bill`, { method: 'POST', headers: qbHeaders(accessToken), body: JSON.stringify({ VendorRef: { value: input.vendorId }, Line: [{ DetailType: 'AccountBasedExpenseLineDetail', Amount: input.amount, ...(input.description ? { Description: input.description } : {}), AccountBasedExpenseLineDetail: { AccountRef: { value: input.accountId } } }] }), });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw qbError('create bill', res, data);
    const b = data.Bill || {};
    return { id: b.Id, total: b.TotalAmt != null ? b.TotalAmt : null, balance: b.Balance != null ? b.Balance : null };
  },
};
