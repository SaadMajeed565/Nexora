// Hugging Face — Classify text. Self-contained: only uses Node's built-in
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
  name: 'Classify text',
  write: false,
  description: 'Classifies text (e.g. sentiment) with a Hugging Face text-classification model.',
  input: z.object({
    model: z.string().min(1, 'A model is required'),
    text: z.string().min(1, 'Text is required'),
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
        body: JSON.stringify({ inputs: input.text }),
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(
        `huggingface: classify text failed (${res.status}): ${typeof data.error === 'string' ? data.error : 'unknown error'}`
      );
    }
    const flat = Array.isArray(data) && Array.isArray(data[0]) ? data[0] : data;
    const labels = (flat || []).map((l) => ({ label: l.label, score: l.score }));
    return { labels, topLabel: labels[0] || null, model: input.model };
  },
};
