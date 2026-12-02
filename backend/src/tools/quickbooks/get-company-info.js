// QuickBooks — Get company info. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Get company info',
  write: false,
  description: 'Fetches the QuickBooks company profile for the connected realm.',
  input: z.object({}),
  run: async (credentials) => {
    const { accessToken, realmId, base } = getCredentials(credentials);
    const res = await fetch(`${base}/v3/company/${realmId}/companyinfo/${realmId}`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const fault = data && data.Fault && data.Fault.Error && data.Fault.Error[0];
      throw new Error(`quickbooks: get company info failed (${res.status}): ${(fault && (fault.Detail || fault.Message)) || 'unknown error'}`);
    }
    const info = data.CompanyInfo || {};
    return {
      id: info.Id || realmId,
      name: info.CompanyName || null,
      legalName: info.LegalName || null,
      country: info.Country || null,
      email: info.Email ? info.Email.Address : null,
    };
  },
};
