// Intercom — Create conversation. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Create conversation',
  write: true,
  description: 'Starts a new conversation from an admin to a user in Intercom.',
  input: z.object({
    adminId: z.string().min(1, 'An admin ID is required'),
    body: z.string().min(1, 'A message body is required'),
  }),
  run: async (credentials, input) => {
    const { accessToken } = getCredentials(credentials);
    const res = await fetch('https://api.intercom.io/conversations', {
      method: 'POST',
      headers: headers(accessToken),
      body: JSON.stringify({
        from: { type: 'admin', id: input.adminId },
        body: input.body,
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`intercom: create conversation failed (${res.status}): ${intercomError(data)}`);
    }
    return { id: data.id, createdAt: data.created_at || null };
  },
};
