// WordPress — Create comment. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Create comment',
  write: true,
  description: 'Posts a comment on a WordPress post.',
  input: z.object({
    postId: z.number().int().positive('A post ID is required'),
        content: z.string().min(1, 'Comment content is required'),
        authorName: z.string().optional(),
        authorEmail: z.string().email().optional(),
  }),
  run: async (credentials, input) => {
    const creds = getCredentials(credentials);
    const res = await fetch(`${baseUrl(creds)}/comments`, { method: 'POST', headers: { Authorization: authHeader(creds), 'Content-Type': 'application/json' }, body: JSON.stringify({ post: input.postId, content: input.content, ...(input.authorName ? { author_name: input.authorName } : {}), ...(input.authorEmail ? { author_email: input.authorEmail } : {}) }), });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw wpError('create comment', res, data);
    return { id: data.id, post: data.post || input.postId, status: data.status || null };
  },
};
