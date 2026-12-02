// Square — Create customer. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { accessToken, sandbox } (sandbox optional boolean; accessToken from the Square developer dashboard).
const { z } = require('zod');

function getCredentials(credentials) {
  const { accessToken, sandbox } = credentials || {};
  if (!accessToken) {
    throw new Error('square: credentials are required (accessToken)');
  }
  const base = sandbox ? 'https://connect.squareupsandbox.com' : 'https://connect.squareup.com';
  return { accessToken, base };
}

function squareError(action, res, data) {
  const first = data && data.errors && data.errors[0];
  return new Error(`square: ${action} failed (${res.status}): ${(first && (first.detail || first.code)) || 'unknown error'}`);
}

module.exports = {
  toolkit: 'square',
  name: 'Create customer',
  write: true,
  description: 'Creates a customer in Square.',
  input: z.object({
    givenName: z.string().min(1, 'A given name is required'),
        familyName: z.string().optional(),
        email: z.string().email().optional(),
        phone: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const { accessToken, base } = getCredentials(credentials);
    const res = await fetch(`${base}/v2/customers`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        'Square-Version': '2024-06-04',
      },
      body: JSON.stringify({ given_name: input.givenName, ...(input.familyName ? { family_name: input.familyName } : {}), ...(input.email ? { email_address: input.email } : {}), ...(input.phone ? { phone_number: input.phone } : {}) }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw squareError('create customer', res, data);
    const c = data.customer || {};
    return { id: c.id, givenName: c.given_name || input.givenName, email: c.email_address || null };
  },
};
