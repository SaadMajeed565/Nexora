// SendGrid — Add contact. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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

module.exports = {
  toolkit: 'sendgrid',
  name: 'Add contact',
  write: true,
  description: 'Adds (or updates) a contact in SendGrid Marketing, optionally on a list.',
  input: z.object({
    email: z.string().email('A valid email is required'),
    listId: z.string().optional(),
    firstName: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const { apiKey, base } = getCredentials(credentials);
    const res = await fetch(`${base}/marketing/contacts`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        ...(input.listId ? { list_ids: [input.listId] } : {}),
        contacts: [
          {
            email: input.email,
            ...(input.firstName ? { first_name: input.firstName } : {}),
          },
        ],
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const first = data && data.errors && data.errors[0];
      throw new Error(`sendgrid: add contact failed (${res.status}): ${(first && first.message) || 'unknown error'}`);
    }
    return {
      jobId: (data && data.job_id) || null,
      email: input.email,
    };
  },
};
