// Typeform — Update form. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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

function typeformError(action, res, data) {
  return new Error(`typeform: ${action} failed (${res.status}): ${(data && (data.description || data.code)) || 'unknown error'}`);
}

module.exports = {
  toolkit: 'typeform',
  name: 'Update form',
  write: true,
  description: 'Replaces a Typeform form (full PUT: title and one short-text question).',
  input: z.object({
    formId: z.string().min(1, 'A form ID is required'),
        title: z.string().min(1, 'A form title is required'),
        questionTitle: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const { accessToken } = getCredentials(credentials);
    const res = await fetch(`https://api.typeform.com/forms/${encodeURIComponent(input.formId)}`, { method: 'PUT', headers: { Authorization: `Bearer ${accessToken}`, accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify({ title: input.title, fields: [{ title: input.questionTitle || 'Your answer', type: 'short_text' }] }), });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw typeformError('update form', res, data);
    return { id: (data && data.id) || input.formId, title: (data && data.title) || input.title };
  },
};
