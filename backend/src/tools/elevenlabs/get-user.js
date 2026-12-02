// ElevenLabs — Get user. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Get user',
  write: false,
  description: 'Gets the ElevenLabs account user and subscription / character usage.',
  input: z.object({}),
  run: async (credentials) => {
    const { apiKey } = getCredentials(credentials);
    const res = await fetch('https://api.elevenlabs.io/v1/user', {
      headers: { 'xi-api-key': apiKey, accept: 'application/json' },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const detail = (data && data.detail && (data.detail.message || data.detail)) || 'unknown error';
      throw new Error(`elevenlabs: get user failed (${res.status}): ${detail}`);
    }
    const sub = data.subscription || {};
    return {
      firstName: data.first_name || null,
      tier: sub.tier || null,
      characterCount: sub.character_count || 0,
      characterLimit: sub.character_limit || 0,
      charactersRemaining: (sub.character_limit || 0) - (sub.character_count || 0),
      voiceLimit: sub.voice_limit || null,
    };
  },
};
