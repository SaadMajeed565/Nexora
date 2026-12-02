// WordPress — Create post. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Create post',
  write: true,
  description: 'Creates a post on a WordPress site.',
  input: z.object({
    title: z.string().min(1, 'A post title is required'),
    content: z.string().min(1, 'Post content is required'),
    status: z.enum(['draft', 'publish']).default('draft'),
  }),
  run: async (credentials, input) => {
    const creds = getCredentials(credentials);
    const res = await fetch(`${baseUrl(creds)}/posts`, {
      method: 'POST',
      headers: {
        Authorization: authHeader(creds),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        title: input.title,
        content: input.content,
        status: input.status || 'draft',
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`wordpress: create post failed (${res.status}): ${(data && data.message) || 'unknown error'}`);
    }
    return {
      id: data.id,
      title: (data.title && data.title.rendered) || input.title,
      status: data.status,
      link: data.link || null,
    };
  },
};
