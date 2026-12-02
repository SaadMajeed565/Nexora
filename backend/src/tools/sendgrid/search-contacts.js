// SendGrid — Search contacts. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { apiKey } (apiKey = SendGrid API key).
const { z } = require('zod');

function getCredentials(credentials) {
  const { apiKey } = credentials || {};
  if (!apiKey) {
    throw new Error('sendgrid: credentials are required (apiKey)');
  }
  return { apiKey, base: 'https://api.sendgrid.com/v3' };
}

async function sgFetch(credentials, path, options) {
  const { apiKey, base } = getCredentials(credentials);
  const res = await fetch(`${base}${path}`, {
    ...(options || {}),
    headers: {
      Authorization: 'Bearer ' + apiKey,
      'Content-Type': 'application/json',
      ...((options && options.headers) || {}),
    },
  });
  return res;
}

function sgError(res, data) {
  const first = data && data.errors && data.errors[0];
  return new Error(`sendgrid: request failed (${res.status}): ${(first && first.message) || 'unknown error'}`);
}

module.exports = {
  toolkit: 'sendgrid',
  name: 'Search contacts',
  write: false,
  description: 'Finds a SendGrid Marketing contact by exact email address.',
  input: z.object({
    email: z.string().email('A valid email is required'),
  }),
  run: async (credentials, input) => {
    const res = await sgFetch(credentials, '/marketing/contacts/search', { method: 'POST', body: JSON.stringify({ query: `email = '${input.email.toLowerCase().replace(/'/g, '')}'` }) });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw sgError(res, data);
    const contacts = ((data && data.result) || []).map((c) => ({ id: c.id, email: c.email, firstName: c.first_name || null, lastName: c.last_name || null }));
    return { contacts, count: contacts.length };
  },
};
