// ElevenLabs — Get voice. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Get voice',
  write: false,
  description: 'Retrieves one ElevenLabs voice, including its default settings.',
  input: z.object({
    voiceId: z.string().min(1, 'A voice id is required'),
  }),
  run: async (credentials, input) => {
    const { apiKey } = getCredentials(credentials);
    const res = await fetch(`https://api.elevenlabs.io/v1/voices/${encodeURIComponent(input.voiceId)}`, {
      headers: { 'xi-api-key': apiKey, accept: 'application/json' },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const detail = (data && data.detail && (data.detail.message || data.detail)) || 'unknown error';
      throw new Error(`elevenlabs: get voice failed (${res.status}): ${detail}`);
    }
    return {
      voiceId: data.voice_id,
      name: data.name,
      category: data.category || null,
      labels: data.labels || {},
      description: data.description || null,
      settings: data.settings || null,
    };
  },
};
