// ElevenLabs — List voices. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'List voices',
  write: false,
  description: 'Lists the voices available on the ElevenLabs account.',
  input: z.object({}),
  run: async (credentials) => {
    const { apiKey } = getCredentials(credentials);
    const res = await fetch('https://api.elevenlabs.io/v1/voices', {
      headers: { 'xi-api-key': apiKey, accept: 'application/json' },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const detail = (data && data.detail && (data.detail.message || data.detail)) || 'unknown error';
      throw new Error(`elevenlabs: list voices failed (${res.status}): ${detail}`);
    }
    return {
      voices: (data.voices || []).map((v) => ({
        voiceId: v.voice_id,
        name: v.name,
        category: v.category,
      })),
    };
  },
};
