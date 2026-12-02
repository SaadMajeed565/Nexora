// WordPress — Update page. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { siteUrl, username, appPassword } (siteUrl = WordPress site URL, username = WordPress username, appPassword = WordPress application password).
const { z } = require('zod');

function getCredentials(credentials) {
  const { siteUrl, username, appPassword } = credentials || {};
  if (!siteUrl || !username || !appPassword) {
    throw new Error('wordpress: credentials are required (siteUrl, username, appPassword)');
  }
  return { siteUrl, username, appPassword };
}

function baseUrl({ siteUrl }) {
  return `${siteUrl.replace(/\/+$/, '')}/wp-json/wp/v2`;
}

function authHeader({ username, appPassword }) {
  return `Basic ${Buffer.from(`${username}:${appPassword}`).toString('base64')}`;
}

function wpError(action, res, data) {
  return new Error(`wordpress: ${action} failed (${res.status}): ${(data && data.message) || 'unknown error'}`);
}

module.exports = {
  toolkit: 'wordpress',
  name: 'Update page',
  write: true,
  description: 'Updates a WordPress page (title, content, status).',
  input: z.object({
    pageId: z.number().int().positive('A page ID is required'),
        title: z.string().optional(),
        content: z.string().optional(),
        status: z.enum(['draft', 'publish']).optional(),
  }),
  run: async (credentials, input) => {
    const creds = getCredentials(credentials);
    const res = await fetch(`${baseUrl(creds)}/pages/${input.pageId}`, { method: 'POST', headers: { Authorization: authHeader(creds), 'Content-Type': 'application/json' }, body: JSON.stringify({ ...(input.title ? { title: input.title } : {}), ...(input.content ? { content: input.content } : {}), ...(input.status ? { status: input.status } : {}) }), });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw wpError('update page', res, data);
    return { id: data.id, title: (data.title && data.title.rendered) || null, status: data.status || null };
  },
};
