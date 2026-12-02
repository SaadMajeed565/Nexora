// WordPress — List comments. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'List comments',
  write: false,
  description: 'Lists comments on a WordPress site, optionally for one post.',
  input: z.object({
    postId: z.number().int().positive().optional(),
        perPage: z.number().int().min(1).max(100).optional().default(20),
  }),
  run: async (credentials, input) => {
    const creds = getCredentials(credentials);
    const qs = `per_page=${input.perPage}${input.postId ? `&post=${input.postId}` : ''}&_fields=id,post,author_name,status,date,content`;
    const res = await fetch(`${baseUrl(creds)}/comments?${qs}`, {
      headers: { Authorization: authHeader(creds), 'Content-Type': 'application/json' },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw wpError('list comments', res, data);
    const comments = (Array.isArray(data) ? data : []).map((c) => ({ id: c.id, post: c.post || null, authorName: c.author_name || null, status: c.status || null, content: (c.content && c.content.rendered) || null }));
    return { comments, count: comments.length };
  },
};
