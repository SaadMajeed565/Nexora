// QuickBooks — Create customer. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Create customer',
  write: true,
  description: 'Creates a customer in QuickBooks.',
  input: z.object({
    displayName: z.string().min(1, 'A display name is required'),
    email: z.string().email().optional(),
  }),
  run: async (credentials, input) => {
    const { accessToken, realmId, base } = getCredentials(credentials);
    const res = await fetch(`${base}/v3/company/${realmId}/customer`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        DisplayName: input.displayName,
        ...(input.email ? { PrimaryEmailAddr: { Address: input.email } } : {}),
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const fault = data && data.Fault && data.Fault.Error && data.Fault.Error[0];
      throw new Error(`quickbooks: create customer failed (${res.status}): ${(fault && (fault.Detail || fault.Message)) || 'unknown error'}`);
    }
    const customer = data.Customer || {};
    return {
      id: customer.Id,
      displayName: customer.DisplayName || input.displayName,
    };
  },
};
