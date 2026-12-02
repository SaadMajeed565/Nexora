// Xero — Create contact. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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

module.exports = {
  toolkit: 'xero',
  name: 'Create contact',
  write: true,
  description: 'Creates a contact in Xero.',
  input: z.object({
    name: z.string().min(1, 'A contact name is required'),
    email: z.string().email().optional(),
  }),
  run: async (credentials, input) => {
    const { accessToken, tenantId, base } = getCredentials(credentials);
    const res = await fetch(`${base}/Contacts`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Xero-tenant-id': tenantId,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        Contacts: [
          {
            Name: input.name,
            ...(input.email ? { EmailAddress: input.email } : {}),
          },
        ],
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`xero: create contact failed (${res.status}): ${(data && (data.Detail || data.Message || data.Title)) || 'unknown error'}`);
    }
    const contact = (data.Contacts && data.Contacts[0]) || {};
    return {
      id: contact.ContactID,
      name: contact.Name || input.name,
    };
  },
};
