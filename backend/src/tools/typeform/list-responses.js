// Typeform — List responses. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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

// Answers come back in many shapes (text, choice, boolean, number, ...).
// Flatten each to a field ref plus a simple scalar value when there is one.
function flattenAnswer(answer) {
  const field = (answer && answer.field) || {};
  let value = null;
  if (answer) {
    if (typeof answer.text === 'string') value = answer.text;
    else if (answer.choice && typeof answer.choice.label === 'string') value = answer.choice.label;
    else if (typeof answer.boolean === 'boolean') value = answer.boolean;
    else if (typeof answer.number === 'number') value = answer.number;
    else if (typeof answer.email === 'string') value = answer.email;
    else if (typeof answer.url === 'string') value = answer.url;
    else if (typeof answer.date === 'string') value = answer.date;
  }
  return { field: field.ref || field.id || null, value };
}

module.exports = {
  toolkit: 'typeform',
  name: 'List responses',
  write: false,
  description: 'Lists recent responses submitted to a Typeform form.',
  input: z.object({
    formId: z.string().min(1, 'A form ID is required'),
    limit: z.number().int().min(1).max(100).optional().default(20),
  }),
  run: async (credentials, input) => {
    const { accessToken } = getCredentials(credentials);
    const res = await fetch(
      `https://api.typeform.com/forms/${encodeURIComponent(input.formId)}/responses?page_size=${input.limit}`,
      {
        headers: { Authorization: `Bearer ${accessToken}`, accept: 'application/json' },
      }
    );
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`typeform: list responses failed (${res.status}): ${(data && (data.description || data.code)) || 'unknown error'}`);
    }
    return {
      responses: (data.items || []).map((item) => ({
        responseId: item.response_id,
        submittedAt: item.submitted_at || item.landed_at || null,
        answers: (item.answers || []).map(flattenAnswer),
      })),
    };
  },
};
