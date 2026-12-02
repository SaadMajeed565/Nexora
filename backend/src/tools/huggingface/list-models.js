// Hugging Face — List models. Self-contained: only uses Node's built-in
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
  name: 'List models',
  write: false,
  description: 'Searches models on the Hugging Face Hub.',
  input: z.object({
    search: z.string().min(1, 'A search term is required').optional(),
    task: z.string().min(1, 'A task is required').optional(),
    limit: z.number().int().min(1).max(100).optional().default(20),
  }),
  run: async (credentials, input) => {
    const { apiKey } = getCredentials(credentials);
    const params = new URLSearchParams({ limit: String(input.limit) });
    if (input.search) params.set('search', input.search);
    if (input.task) params.set('pipeline_tag', input.task);
    const res = await fetch(`https://huggingface.co/api/models?${params.toString()}`, {
      headers: { Authorization: `Bearer ${apiKey}`, accept: 'application/json' },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(
        `huggingface: list models failed (${res.status}): ${typeof data.error === 'string' ? data.error : 'unknown error'}`
      );
    }
    const models = (Array.isArray(data) ? data : []).map((m) => ({
      id: m.id,
      task: m.pipeline_tag || null,
      downloads: m.downloads || 0,
      likes: m.likes || 0,
    }));
    return { models, count: models.length };
  },
};
