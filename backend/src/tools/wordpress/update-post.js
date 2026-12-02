// WordPress — Update post. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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

module.exports = {
  toolkit: 'wordpress',
  name: 'Update post',
  write: true,
  description: 'Updates the title, content or status of a WordPress post.',
  input: z.object({
    postId: z.number().int().positive('A post ID is required'),
    title: z.string().min(1).optional(),
    content: z.string().optional(),
    status: z.enum(['draft', 'publish', 'private', 'pending']).optional(),
  }),
  run: async (credentials, input) => {
    const creds = getCredentials(credentials);
    const body = {};
    if (input.title) body.title = input.title;
    if (input.content !== undefined) body.content = input.content;
    if (input.status) body.status = input.status;
    const res = await fetch(`${baseUrl(creds)}/posts/${input.postId}`, {
      method: 'POST',
      headers: {
        Authorization: authHeader(creds),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`wordpress: update post failed (${res.status}): ${(data && data.message) || 'unknown error'}`);
    }
    return {
      id: data.id,
      title: (data.title && data.title.rendered) || null,
      status: data.status,
      link: data.link || null,
    };
  },
};
