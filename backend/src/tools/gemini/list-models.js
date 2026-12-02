// Gemini — List models. Self-contained: only uses Node's built-in global
// fetch + zod — the @google/generative-ai SDK has no model-listing method,
// so this calls the Generative Language REST API directly. Copyable
// verbatim into a generated agent project — no Nexora backend imports, no
// sibling tool files. Credentials are passed in by the caller (from the
// secrets store); this file never reads process.env and never hardcodes
// a key.
//
// Expected credentials: { apiKey } (a Google AI Studio API key).
const { z } = require('zod');

function getCredentials(credentials) {
  const { apiKey } = credentials || {};
  if (!apiKey) {
    throw new Error('gemini: credentials are required (apiKey)');
  }
  return { apiKey };
}

module.exports = {
  toolkit: 'gemini',
  name: 'List models',
  write: false,
  description: 'Lists the Google Gemini models available to the API key.',
  input: z.object({}),
  run: async (credentials) => {
    const { apiKey } = getCredentials(credentials);
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
      headers: { 'x-goog-api-key': apiKey, accept: 'application/json' },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const detail =
        (data && data.error && data.error.message) || 'unknown error';
      throw new Error(`gemini: list models failed (${res.status}): ${detail}`);
    }
    const models = (data.models || []).map((m) => ({
      name: m.name,
      displayName: m.displayName || null,
      description: m.description || null,
      supportedMethods: m.supportedGenerationMethods || [],
    }));
    return { models, count: models.length };
  },
};
