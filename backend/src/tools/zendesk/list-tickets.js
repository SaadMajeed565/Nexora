// Zendesk — List tickets. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { subdomain, email, apiToken } (subdomain = your Zendesk subdomain, email = agent email, apiToken = Zendesk API token).
const { z } = require('zod');

function getCredentials(credentials) {
  const { subdomain, email, apiToken } = credentials || {};
  if (!subdomain || !email || !apiToken) {
    throw new Error('zendesk: credentials are required (subdomain, email, apiToken)');
  }
  return { subdomain, email, apiToken };
}

function authHeader({ email, apiToken }) {
  return `Basic ${Buffer.from(`${email}/token:${apiToken}`).toString('base64')}`;
}

module.exports = {
  toolkit: 'zendesk',
  name: 'List tickets',
  write: false,
  description: 'Lists tickets in Zendesk.',
  input: z.object({
    limit: z.number().int().min(1).max(100).default(20),
  }),
  run: async (credentials, input) => {
    const creds = getCredentials(credentials);
    const limit = input.limit ?? 20;
    const res = await fetch(`https://${creds.subdomain}.zendesk.com/api/v2/tickets.json?per_page=${limit}`, {
      headers: {
        Authorization: authHeader(creds),
        'Content-Type': 'application/json',
      },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`zendesk: list tickets failed (${res.status}): ${(data && (data.error || data.description)) || 'unknown error'}`);
    }
    const tickets = (data.tickets || []).map((t) => ({
      id: t.id,
      subject: t.subject,
      status: t.status,
      priority: t.priority,
    }));
    return { tickets, count: tickets.length };
  },
};
