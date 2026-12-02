// Mailchimp — Add member tags. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { apiKey } (apiKey = Mailchimp API key; its suffix after the last "-" is the datacenter, e.g. us21).
const { z } = require('zod');

function getCredentials(credentials) {
  const { apiKey } = credentials || {};
  if (!apiKey) {
    throw new Error('mailchimp: credentials are required (apiKey)');
  }
  const dc = apiKey.slice(apiKey.lastIndexOf('-') + 1);
  const base = `https://${dc}.api.mailchimp.com/3.0`;
  const auth = `Basic ${Buffer.from(`anystring:${apiKey}`).toString('base64')}`;
  return { apiKey, base, auth };
}

async function mcFetch(credentials, path, options) {
  const { base, auth } = getCredentials(credentials);
  const res = await fetch(`${base}${path}`, {
    ...(options || {}),
    headers: {
      Authorization: auth,
      'Content-Type': 'application/json',
      ...((options && options.headers) || {}),
    },
  });
  return res;
}

function mcError(res, data) {
  return new Error(`mailchimp: request failed (${res.status}): ${(data && (data.detail || data.title)) || 'unknown error'}`);
}

function subscriberHash(email) {
  return require('crypto').createHash('md5').update(String(email).toLowerCase()).digest('hex');
}

module.exports = {
  toolkit: 'mailchimp',
  name: 'Add member tags',
  write: true,
  description: 'Adds tags to a member of a Mailchimp audience.',
  input: z.object({
    listId: z.string().min(1, 'A list ID is required'),
    email: z.string().email('A valid email is required'),
    tags: z.array(z.string().min(1)).min(1, 'At least one tag is required'),
  }),
  run: async (credentials, input) => {
    const res = await mcFetch(credentials, `/lists/${encodeURIComponent(input.listId)}/members/${subscriberHash(input.email)}/tags`, { method: 'POST', body: JSON.stringify({ tags: input.tags.map((name) => ({ name, status: 'active' })) }) });
    if (!res.ok) { const data = await res.json().catch(() => null); throw mcError(res, data); }
    return { tagged: true, email: input.email, tags: input.tags };
  },
};
