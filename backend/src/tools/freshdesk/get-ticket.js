// Freshdesk — Get ticket. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Get ticket',
  write: false,
  description: 'Gets a single Freshdesk ticket by ID.',
  input: z.object({
    ticketId: z.number().int().positive('A ticket ID is required'),
  }),
  run: async (credentials, input) => {
    const creds = getCredentials(credentials);
    const res = await fetch(`https://${creds.domain}.freshdesk.com/api/v2/tickets/${input.ticketId}`, {
      headers: {
        Authorization: authHeader(creds),
        'Content-Type': 'application/json',
      },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const first = data && Array.isArray(data.errors) ? data.errors[0] : null;
      throw new Error(`freshdesk: get ticket failed (${res.status}): ${(first && (first.message || first.code)) || (data && data.message) || 'unknown error'}`);
    }
    return {
      id: data.id,
      subject: data.subject,
      description: data.description_text || null,
      status: data.status,
      priority: data.priority,
      requesterId: data.requester_id || null,
      responderId: data.responder_id || null,
      createdAt: data.created_at || null,
      updatedAt: data.updated_at || null,
    };
  },
};
