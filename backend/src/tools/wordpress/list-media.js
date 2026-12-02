// WordPress — List media. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'List media',
  write: false,
  description: 'Lists media library items of a WordPress site.',
  input: z.object({
    perPage: z.number().int().min(1).max(100).optional().default(20),
  }),
  run: async (credentials, input) => {
    const creds = getCredentials(credentials);
    const res = await fetch(`${baseUrl(creds)}/media?per_page=${input.perPage}&_fields=id,title,media_type,source_url,date`, { headers: { Authorization: authHeader(creds), 'Content-Type': 'application/json' }, });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw wpError('list media', res, data);
    const media = (Array.isArray(data) ? data : []).map((m) => ({ id: m.id, title: (m.title && m.title.rendered) || null, mediaType: m.media_type || null, sourceUrl: m.source_url || null }));
    return { media, count: media.length };
  },
};
