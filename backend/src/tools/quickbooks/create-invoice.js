// QuickBooks — Create invoice. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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

module.exports = {
  toolkit: 'quickbooks',
  name: 'Create invoice',
  write: true,
  description: 'Creates a single-line invoice in QuickBooks for a customer.',
  input: z.object({
    customerId: z.string().min(1, 'A customer ID is required'),
    amount: z.number().positive('Amount must be positive'),
    description: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const { accessToken, realmId, base } = getCredentials(credentials);
    const res = await fetch(`${base}/v3/company/${realmId}/invoice`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        CustomerRef: { value: input.customerId },
        Line: [
          {
            DetailType: 'SalesItemLineDetail',
            Amount: input.amount,
            SalesItemLineDetail: {
              Qty: 1,
              UnitPrice: input.amount,
            },
            ...(input.description ? { Description: input.description } : {}),
          },
        ],
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const fault = data && data.Fault && data.Fault.Error && data.Fault.Error[0];
      throw new Error(`quickbooks: create invoice failed (${res.status}): ${(fault && (fault.Detail || fault.Message)) || 'unknown error'}`);
    }
    const invoice = data.Invoice || {};
    return {
      id: invoice.Id,
      docNumber: invoice.DocNumber || null,
      total: invoice.TotalAmt != null ? invoice.TotalAmt : null,
      balance: invoice.Balance != null ? invoice.Balance : null,
    };
  },
};
