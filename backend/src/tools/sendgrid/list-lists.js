// SendGrid — List lists. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'List lists',
  write: false,
  description: 'Lists SendGrid Marketing contact lists.',
  input: z.object({}),
  run: async (credentials) => {
    const { apiKey, base } = getCredentials(credentials);
    const res = await fetch(`${base}/marketing/lists`, {
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const first = data && data.errors && data.errors[0];
      throw new Error(`sendgrid: list lists failed (${res.status}): ${(first && first.message) || 'unknown error'}`);
    }
    const lists = ((data && data.result) || []).map((list) => ({
      id: list.id,
      name: list.name,
      contactCount: list.contact_count != null ? list.contact_count : null,
    }));
    return { lists, count: lists.length };
  },
};
