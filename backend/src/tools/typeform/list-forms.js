// Typeform — List forms. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { accessToken } (a Typeform personal access token).
const { z } = require('zod');

function getCredentials(credentials) {
  const { accessToken } = credentials || {};
  if (!accessToken) {
    throw new Error('typeform: credentials are required (accessToken)');
  }
  return { accessToken };
}

module.exports = {
  toolkit: 'typeform',
  name: 'List forms',
  write: false,
  description: 'Lists forms in the Typeform workspace.',
  input: z.object({
    limit: z.number().int().min(1).max(200).optional().default(20),
  }),
  run: async (credentials, input) => {
    const { accessToken } = getCredentials(credentials);
    const res = await fetch(`https://api.typeform.com/forms?page_size=${input.limit}`, {
      headers: { Authorization: `Bearer ${accessToken}`, accept: 'application/json' },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`typeform: list forms failed (${res.status}): ${(data && (data.description || data.code)) || 'unknown error'}`);
    }
    return {
      forms: (data.items || []).map((f) => ({
        id: f.id,
        title: f.title,
      })),
    };
  },
};
