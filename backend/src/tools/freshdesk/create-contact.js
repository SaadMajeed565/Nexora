// Freshdesk — Create contact. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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

function freshdeskHeaders(creds) {
  return {
    Authorization: authHeader(creds),
    'Content-Type': 'application/json',
  };
}

function freshdeskError(data) {
  const first = data && Array.isArray(data.errors) ? data.errors[0] : null;
  return (first && (first.message || first.code)) || (data && data.message) || 'unknown error';
}

function mapTicket(t) {
  return {
    id: t.id,
    subject: t.subject || null,
    status: t.status !== undefined ? t.status : null,
    priority: t.priority !== undefined ? t.priority : null,
    requesterId: t.requester_id || null,
  };
}

module.exports = {
  toolkit: 'freshdesk',
  name: 'Create contact',
  write: true,
  description: 'Creates a Freshdesk contact.',
  input: z.object({
    name: z.string().min(1, 'A name is required'),
    email: z.string().email('A valid email is required'),
    phone: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const creds = getCredentials(credentials);
    const res = await fetch(`https://${creds.domain}.freshdesk.com/api/v2/contacts`, {
      method: 'POST',
      headers: freshdeskHeaders(creds),
      body: JSON.stringify({
        name: input.name,
        email: input.email,
        ...(input.phone ? { phone: input.phone } : {}),
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`freshdesk: create contact failed (${res.status}): ${freshdeskError(data)}`);
    }
    return { id: data.id, name: data.name || null, email: data.email || null };
  },
};
