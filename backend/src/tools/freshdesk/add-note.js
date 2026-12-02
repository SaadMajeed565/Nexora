// Freshdesk — Add note. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Add note',
  write: true,
  description: 'Adds a note to a Freshdesk ticket.',
  input: z.object({
    ticketId: z.number().int().positive('A ticket ID is required'),
    body: z.string().min(1, 'A note body is required'),
    isPrivate: z.boolean().optional().default(true),
  }),
  run: async (credentials, input) => {
    const creds = getCredentials(credentials);
    const res = await fetch(`https://${creds.domain}.freshdesk.com/api/v2/tickets/${input.ticketId}/notes`, {
      method: 'POST',
      headers: freshdeskHeaders(creds),
      body: JSON.stringify({ body: input.body, private: input.isPrivate }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`freshdesk: add note failed (${res.status}): ${freshdeskError(data)}`);
    }
    return { id: data.id || null, ticketId: input.ticketId, createdAt: data.created_at || null };
  },
};
