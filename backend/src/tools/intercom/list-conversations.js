// Intercom — List conversations. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
    Authorization: `Bearer ${accessToken}`,
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'Intercom-Version': '2.10',
  };
}

module.exports = {
  toolkit: 'intercom',
  name: 'List conversations',
  write: false,
  description: 'Lists conversations in Intercom.',
  input: z.object({
    limit: z.number().int().min(1).max(100).default(20),
  }),
  run: async (credentials, input) => {
    const { accessToken } = getCredentials(credentials);
    const limit = input.limit ?? 20;
    const res = await fetch(`https://api.intercom.io/conversations?per_page=${limit}`, {
      headers: headers(accessToken),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`intercom: list conversations failed (${res.status}): ${(data && data.errors && data.errors[0] && data.errors[0].message) || 'unknown error'}`);
    }
    const conversations = (data.conversations || []).map((c) => ({
      id: c.id,
      title: c.title || null,
      state: c.state,
    }));
    return { conversations, count: conversations.length };
  },
};
