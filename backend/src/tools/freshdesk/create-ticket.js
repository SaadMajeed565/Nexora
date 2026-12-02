// Freshdesk — Create ticket. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Create ticket',
  write: true,
  description: 'Creates a Freshdesk ticket.',
  input: z.object({
    subject: z.string().min(1, 'A ticket subject is required'),
    description: z.string().min(1, 'A ticket description is required'),
    email: z.string().email().optional(),
    requesterId: z.number().int().positive().optional(),
    priority: z.number().int().min(1).max(4).optional(),
    status: z.number().int().min(2).max(5).optional(),
  }),
  run: async (credentials, input) => {
    const creds = getCredentials(credentials);
    const body = {
      subject: input.subject,
      description: input.description,
      status: input.status !== undefined ? input.status : 2,
      ...(input.email ? { email: input.email } : {}),
      ...(input.requesterId ? { requester_id: input.requesterId } : {}),
      ...(input.priority ? { priority: input.priority } : {}),
    };
    const res = await fetch(`https://${creds.domain}.freshdesk.com/api/v2/tickets`, {
      method: 'POST',
      headers: freshdeskHeaders(creds),
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`freshdesk: create ticket failed (${res.status}): ${freshdeskError(data)}`);
    }
    return mapTicket(data || {});
  },
};
