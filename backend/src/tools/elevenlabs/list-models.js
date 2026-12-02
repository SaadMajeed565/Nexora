// ElevenLabs — List models. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { apiKey } (an ElevenLabs API key).
const { z } = require('zod');

function getCredentials(credentials) {
  const { apiKey } = credentials || {};
  if (!apiKey) {
    throw new Error('elevenlabs: credentials are required (apiKey)');
  }
  return { apiKey };
}

module.exports = {
  toolkit: 'elevenlabs',
  name: 'List models',
  write: false,
  description: 'Lists the ElevenLabs models available on the account.',
  input: z.object({}),
  run: async (credentials) => {
    const { apiKey } = getCredentials(credentials);
    const res = await fetch('https://api.elevenlabs.io/v1/models', {
      headers: { 'xi-api-key': apiKey, accept: 'application/json' },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const detail = (data && data.detail && (data.detail.message || data.detail)) || 'unknown error';
      throw new Error(`elevenlabs: list models failed (${res.status}): ${detail}`);
    }
    const models = (Array.isArray(data) ? data : []).map((m) => ({
      modelId: m.model_id,
      name: m.name,
      description: m.description || null,
      canDoTextToSpeech: !!m.can_do_text_to_speech,
      canDoVoiceConversion: !!m.can_do_voice_conversion,
      languages: (m.languages || []).map((l) => l.language_id),
    }));
    return { models, count: models.length };
  },
};
