// Mailchimp — List campaigns. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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

module.exports = {
  toolkit: 'mailchimp',
  name: 'List campaigns',
  write: false,
  description: 'Lists Mailchimp campaigns.',
  input: z.object({
    limit: z.number().int().min(1).max(100).optional().default(20),
  }),
  run: async (credentials, input) => {
    const res = await mcFetch(credentials, `/campaigns?count=${input.limit}`, { method: 'GET' });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw mcError(res, data);
    const campaigns = (data.campaigns || []).map((c) => ({ id: c.id, title: (c.settings && c.settings.title) || null, subject: (c.settings && c.settings.subject_line) || null, status: c.status, type: c.type }));
    return { campaigns, count: campaigns.length };
  },
};
