// Intercom — List admins. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'List admins',
  write: false,
  description: 'Lists the Intercom admins (teammates).',
  input: z.object({}),
  run: async (credentials, input) => {
    const { accessToken } = getCredentials(credentials);
    const res = await fetch('https://api.intercom.io/admins', {
      headers: headers(accessToken),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`intercom: list admins failed (${res.status}): ${intercomError(data)}`);
    }
    const admins = (data.admins || []).map((a) => ({ id: a.id, name: a.name || null, email: a.email || null }));
    return { admins, count: admins.length };
  },
};
