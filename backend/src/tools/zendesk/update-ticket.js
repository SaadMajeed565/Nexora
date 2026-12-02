// Zendesk — Update ticket. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Update ticket',
  write: true,
  description: 'Updates the status, priority or assignee of a Zendesk ticket.',
  input: z.object({
    ticketId: z.number().int().positive('A ticket ID is required'),
    status: z.enum(['new', 'open', 'pending', 'hold', 'solved', 'closed']).optional(),
    priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
    assigneeId: z.number().int().positive().optional(),
  }),
  run: async (credentials, input) => {
    const creds = getCredentials(credentials);
    const ticket = {};
    if (input.status) ticket.status = input.status;
    if (input.priority) ticket.priority = input.priority;
    if (input.assigneeId) ticket.assignee_id = input.assigneeId;
    const res = await fetch(`https://${creds.subdomain}.zendesk.com/api/v2/tickets/${input.ticketId}.json`, {
      method: 'PUT',
      headers: {
        Authorization: authHeader(creds),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ticket }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`zendesk: update ticket failed (${res.status}): ${(data && (data.error || data.description)) || 'unknown error'}`);
    }
    const t = data.ticket || {};
    return {
      id: t.id,
      subject: t.subject,
      status: t.status,
      priority: t.priority,
      assigneeId: t.assignee_id || null,
    };
  },
};
