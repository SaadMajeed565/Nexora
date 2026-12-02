// Zendesk — Create ticket. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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

function zendeskHeaders(creds) {
  return {
    Authorization: authHeader(creds),
    'Content-Type': 'application/json',
  };
}

function zendeskError(data) {
  return (data && (data.error || data.description)) || 'unknown error';
}

function mapTicket(t) {
  return {
    id: t.id,
    subject: t.subject,
    status: t.status || null,
    priority: t.priority || null,
    requesterId: t.requester_id || null,
    assigneeId: t.assignee_id || null,
  };
}

module.exports = {
  toolkit: 'zendesk',
  name: 'Create ticket',
  write: true,
  description: 'Creates a Zendesk ticket.',
  input: z.object({
    subject: z.string().min(1, 'A ticket subject is required'),
    comment: z.string().min(1, 'An opening comment is required'),
    priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
    status: z.enum(['new', 'open', 'pending', 'hold']).optional(),
    requesterId: z.number().int().positive().optional(),
  }),
  run: async (credentials, input) => {
    const creds = getCredentials(credentials);
    const ticket = {
      subject: input.subject,
      comment: { body: input.comment },
      ...(input.priority ? { priority: input.priority } : {}),
      ...(input.status ? { status: input.status } : {}),
      ...(input.requesterId ? { requester_id: input.requesterId } : {}),
    };
    const res = await fetch(`https://${creds.subdomain}.zendesk.com/api/v2/tickets.json`, {
      method: 'POST',
      headers: zendeskHeaders(creds),
      body: JSON.stringify({ ticket }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`zendesk: create ticket failed (${res.status}): ${zendeskError(data)}`);
    }
    return mapTicket(data.ticket || {});
  },
};
