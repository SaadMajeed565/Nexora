// Typeform — Get form. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Get form',
  write: false,
  description: 'Returns a Typeform form\'s title and field labels.',
  input: z.object({
    formId: z.string().min(1, 'A form ID is required'),
  }),
  run: async (credentials, input) => {
    const { accessToken } = getCredentials(credentials);
    const res = await fetch(`https://api.typeform.com/forms/${encodeURIComponent(input.formId)}`, {
      headers: { Authorization: `Bearer ${accessToken}`, accept: 'application/json' },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`typeform: get form failed (${res.status}): ${(data && (data.description || data.code)) || 'unknown error'}`);
    }
    const fields = data.fields || [];
    return {
      id: data.id,
      title: data.title,
      fieldCount: fields.length,
      fields: fields.map((f) => f.title || f.ref || f.id),
    };
  },
};
