// WordPress — List posts. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'List posts',
  write: false,
  description: 'Lists posts on a WordPress site.',
  input: z.object({
    limit: z.number().int().min(1).max(100).default(20),
  }),
  run: async (credentials, input) => {
    const creds = getCredentials(credentials);
    const limit = input.limit ?? 20;
    const res = await fetch(`${baseUrl(creds)}/posts?per_page=${limit}&_fields=id,title,status,link,date`, {
      headers: {
        Authorization: authHeader(creds),
      },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`wordpress: list posts failed (${res.status}): ${(data && data.message) || 'unknown error'}`);
    }
    const posts = (Array.isArray(data) ? data : []).map((p) => ({
      id: p.id,
      title: (p.title && p.title.rendered) || null,
      status: p.status,
      link: p.link || null,
      date: p.date || null,
    }));
    return { posts, count: posts.length };
  },
};
