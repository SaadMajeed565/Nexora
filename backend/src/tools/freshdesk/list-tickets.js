// Freshdesk — List tickets. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { domain, apiKey } (domain = your Freshdesk domain, apiKey = Freshdesk API key).
const { z } = require('zod');

function getCredentials(credentials) {
  const { domain, apiKey } = credentials || {};
  if (!domain || !apiKey) {
    throw new Error('freshdesk: credentials are required (domain, apiKey)');
  }
  return { domain, apiKey };
}

function authHeader({ apiKey }) {
  return `Basic ${Buffer.from(`${apiKey}:X`).toString('base64')}`;
}

module.exports = {
  toolkit: 'freshdesk',
  name: 'List tickets',
  write: false,
  description: 'Lists tickets in Freshdesk.',
  input: z.object({
    limit: z.number().int().min(1).max(100).default(20),
  }),
  run: async (credentials, input) => {
    const creds = getCredentials(credentials);
    const limit = input.limit ?? 20;
    const res = await fetch(`https://${creds.domain}.freshdesk.com/api/v2/tickets?per_page=${limit}`, {
      headers: {
        Authorization: authHeader(creds),
        'Content-Type': 'application/json',
      },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const first = Array.isArray(data && data.errors) ? data.errors[0] : null;
      throw new Error(`freshdesk: list tickets failed (${res.status}): ${(first && (first.message || first.code)) || (data && data.message) || 'unknown error'}`);
    }
    const tickets = (Array.isArray(data) ? data : []).map((t) => ({
      id: t.id,
      subject: t.subject,
      status: t.status,
      priority: t.priority,
    }));
    return { tickets, count: tickets.length };
  },
};
