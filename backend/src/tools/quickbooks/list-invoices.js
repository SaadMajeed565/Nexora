// QuickBooks — List invoices. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'List invoices',
  write: false,
  description: 'Lists invoices from QuickBooks.',
  input: z.object({
    limit: z.number().int().min(1).max(100).default(20),
  }),
  run: async (credentials, input) => {
    const { accessToken, realmId, base } = getCredentials(credentials);
    const query = encodeURIComponent(`select * from Invoice maxresults ${input.limit}`);
    const res = await fetch(`${base}/v3/company/${realmId}/query?query=${query}`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const fault = data && data.Fault && data.Fault.Error && data.Fault.Error[0];
      throw new Error(`quickbooks: list invoices failed (${res.status}): ${(fault && (fault.Detail || fault.Message)) || 'unknown error'}`);
    }
    const invoices = ((data.QueryResponse && data.QueryResponse.Invoice) || []).map((inv) => ({
      id: inv.Id,
      docNumber: inv.DocNumber || null,
      customerId: inv.CustomerRef ? inv.CustomerRef.value : null,
      total: inv.TotalAmt != null ? inv.TotalAmt : null,
      balance: inv.Balance != null ? inv.Balance : null,
      dueDate: inv.DueDate || null,
    }));
    return { invoices, count: invoices.length };
  },
};
