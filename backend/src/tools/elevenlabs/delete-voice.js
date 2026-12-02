// ElevenLabs — Delete voice. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Delete voice',
  write: true,
  description: 'Deletes one ElevenLabs voice.',
  input: z.object({
    voiceId: z.string().min(1, 'A voice id is required'),
  }),
  run: async (credentials, input) => {
    const { apiKey } = getCredentials(credentials);
    const res = await fetch(`https://api.elevenlabs.io/v1/voices/${encodeURIComponent(input.voiceId)}`, {
      method: 'DELETE',
      headers: { 'xi-api-key': apiKey, accept: 'application/json' },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const detail = (data && data.detail && (data.detail.message || data.detail)) || 'unknown error';
      throw new Error(`elevenlabs: delete voice failed (${res.status}): ${detail}`);
    }
    return { voiceId: input.voiceId, deleted: true, status: (data && data.status) || 'ok' };
  },
};
