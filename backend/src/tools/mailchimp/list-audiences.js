// Mailchimp — List audiences. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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

module.exports = {
  toolkit: 'mailchimp',
  name: 'List audiences',
  write: false,
  description: 'Lists Mailchimp audiences (lists).',
  input: z.object({
    limit: z.number().int().min(1).max(100).default(20),
  }),
  run: async (credentials, input) => {
    const { base, auth } = getCredentials(credentials);
    const res = await fetch(`${base}/lists?count=${input.limit}`, {
      headers: {
        Authorization: auth,
      },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`mailchimp: list audiences failed (${res.status}): ${(data && (data.detail || data.title)) || 'unknown error'}`);
    }
    const audiences = (data.lists || []).map((list) => ({
      id: list.id,
      name: list.name,
      memberCount: list.stats ? list.stats.member_count : null,
    }));
    return { audiences, count: audiences.length };
  },
};
