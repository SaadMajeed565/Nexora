// Intercom — Assign conversation. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { accessToken } (accessToken = Intercom access token).
const { z } = require('zod');

function getCredentials(credentials) {
  const { accessToken } = credentials || {};
  if (!accessToken) {
    throw new Error('intercom: credentials are required (accessToken)');
  }
  return { accessToken };
}

function headers(accessToken) {
  return {
    Authorization: 'Bearer ' + accessToken,
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'Intercom-Version': '2.10',
  };
}

function intercomError(data) {
  return (data && data.errors && data.errors[0] && data.errors[0].message) || 'unknown error';
}

module.exports = {
  toolkit: 'intercom',
  name: 'Assign conversation',
  write: true,
  description: 'Assigns an Intercom conversation to an admin.',
  input: z.object({
    conversationId: z.string().min(1, 'A conversation ID is required'),
    adminId: z.string().min(1, 'The assigning admin ID is required'),
    assigneeId: z.string().min(1, 'The assignee admin ID is required'),
  }),
  run: async (credentials, input) => {
    const { accessToken } = getCredentials(credentials);
    const res = await fetch(`https://api.intercom.io/conversations/${encodeURIComponent(input.conversationId)}/reply`, {
      method: 'POST',
      headers: headers(accessToken),
      body: JSON.stringify({
        message_type: 'assignment',
        type: 'admin',
        admin_id: input.adminId,
        assignee_id: input.assigneeId,
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`intercom: assign conversation failed (${res.status}): ${intercomError(data)}`);
    }
    return { id: data.id, state: data.state || null };
  },
};
