// Ollama — Delete model. Self-contained: only uses Node's built-in global fetch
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
  name: 'Delete model',
  write: true,
  description: 'Deletes a model from the local Ollama server.',
  input: z.object({
    model: z.string().min(1, 'A model is required'),
  }),
  run: async (credentials, input) => {
    const baseUrl = getBaseUrl(credentials);
    const res = await fetch(`${baseUrl}/api/delete`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: input.model }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(
        `ollama: delete model failed (${res.status}): ${typeof data.error === 'string' ? data.error : 'unknown error'}`
      );
    }
    return { model: input.model, deleted: true };
  },
};
