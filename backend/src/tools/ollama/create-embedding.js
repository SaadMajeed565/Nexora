// Ollama — Create embedding. Self-contained: only uses Node's built-in global fetch
// + zod — no extra SDK. Copyable verbatim into a generated agent project —
// no Nexora backend imports, no sibling tool files. Credentials are passed
// in by the caller (from the secrets store); this file never reads
// process.env and never hardcodes a key.
//
// Expected credentials: { baseUrl? } (optional — Ollama runs locally
// without a key; defaults to http://localhost:11434).
const { z } = require('zod');

function getBaseUrl(credentials) {
  return ((credentials && credentials.baseUrl) || 'http://localhost:11434').replace(/\/+$/, '');
}

module.exports = {
  toolkit: 'ollama',
  name: 'Create embedding',
  write: false,
  description: 'Creates embedding vectors for text with a local Ollama model.',
  input: z.object({
    model: z.string().min(1, 'A model is required'),
    text: z.union([
      z.string().min(1, 'Text is required'),
      z.array(z.string().min(1, 'Text is required')).min(1, 'At least one text is required'),
    ]),
  }),
  run: async (credentials, input) => {
    const baseUrl = getBaseUrl(credentials);
    const res = await fetch(`${baseUrl}/api/embed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: input.model, input: input.text }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(
        `ollama: create embedding failed (${res.status}): ${typeof data.error === 'string' ? data.error : 'unknown error'}`
      );
    }
    const embeddings = data.embeddings || [];
    return {
      embedding: embeddings[0] || [],
      embeddings,
      model: data.model || input.model,
    };
  },
};
