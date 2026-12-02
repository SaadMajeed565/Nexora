// Ollama — Pull model. Self-contained: only uses Node's built-in global fetch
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
  name: 'Pull model',
  write: true,
  description:
    'Downloads a model onto the local Ollama server. This is a long-running mutation: large models can take many minutes and gigabytes of disk.',
  input: z.object({
    model: z.string().min(1, 'A model is required'),
  }),
  run: async (credentials, input) => {
    const baseUrl = getBaseUrl(credentials);
    const res = await fetch(`${baseUrl}/api/pull`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: input.model, stream: false }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(
        `ollama: pull model failed (${res.status}): ${typeof data.error === 'string' ? data.error : 'unknown error'}`
      );
    }
    return { model: input.model, status: data.status || 'success' };
  },
};
