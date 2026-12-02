// Zendesk — Create user. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Create user',
  write: true,
  description: 'Creates a Zendesk user.',
  input: z.object({
    name: z.string().min(1, 'A name is required'),
    email: z.string().email('A valid email is required'),
    role: z.enum(['end-user', 'agent', 'admin']).optional(),
  }),
  run: async (credentials, input) => {
    const creds = getCredentials(credentials);
    const res = await fetch(`https://${creds.subdomain}.zendesk.com/api/v2/users.json`, {
      method: 'POST',
      headers: zendeskHeaders(creds),
      body: JSON.stringify({
        user: {
          name: input.name,
          email: input.email,
          ...(input.role ? { role: input.role } : {}),
        },
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`zendesk: create user failed (${res.status}): ${zendeskError(data)}`);
    }
    const u = data.user || {};
    return { id: u.id, name: u.name || null, email: u.email || null };
  },
};
