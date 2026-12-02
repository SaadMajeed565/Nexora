// Hugging Face — Summarise text. Self-contained: only uses Node's built-in
// global fetch + zod — no extra SDK. Copyable verbatim into a generated
// agent project — no Nexora backend imports, no sibling tool files.
// Credentials are passed in by the caller (from the secrets store); this
// file never reads process.env and never hardcodes a key.
//
// Expected credentials: { apiKey } (a Hugging Face access token).
const { z } = require('zod');

function getCredentials(credentials) {
  const { apiKey } = credentials || {};
  if (!apiKey) {
    throw new Error('huggingface: credentials are required (apiKey)');
  }
  return { apiKey };
}

module.exports = {
  toolkit: 'huggingface',
  name: 'Summarise text',
  write: false,
  description: 'Summarises text with a Hugging Face summarization model.',
  input: z.object({
    model: z.string().min(1, 'A model is required'),
    text: z.string().min(1, 'Text is required'),
    maxLength: z.number().int().min(1).max(1024).optional().default(130),
    minLength: z.number().int().min(1).max(1024).optional(),
  }),
  run: async (credentials, input) => {
    const { apiKey } = getCredentials(credentials);
    const res = await fetch(
      `https://router.huggingface.co/hf-inference/models/${input.model}`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          inputs: input.text,
          parameters: {
            max_length: input.maxLength,
            ...(input.minLength !== undefined ? { min_length: input.minLength } : {}),
          },
        }),
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(
        `huggingface: summarise failed (${res.status}): ${typeof data.error === 'string' ? data.error : 'unknown error'}`
      );
    }
    const first = Array.isArray(data) ? data[0] : data;
    return { summary: (first && first.summary_text) || '', model: input.model };
  },
};
