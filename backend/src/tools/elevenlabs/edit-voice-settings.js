// ElevenLabs — Edit voice settings. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Edit voice settings',
  write: true,
  description: 'Updates the default settings (stability, similarity, style, speaker boost) of an ElevenLabs voice.',
  input: z.object({
    voiceId: z.string().min(1, 'A voice id is required'),
    stability: z.number().min(0).max(1).optional().default(0.5),
    similarityBoost: z.number().min(0).max(1).optional().default(0.75),
    style: z.number().min(0).max(1).optional(),
    useSpeakerBoost: z.boolean().optional(),
  }),
  run: async (credentials, input) => {
    const { apiKey } = getCredentials(credentials);
    const res = await fetch(
      `https://api.elevenlabs.io/v1/voices/${encodeURIComponent(input.voiceId)}/settings/edit`,
      {
        method: 'POST',
        headers: {
          'xi-api-key': apiKey,
          'Content-Type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify({
          stability: input.stability,
          similarity_boost: input.similarityBoost,
          ...(input.style !== undefined ? { style: input.style } : {}),
          ...(input.useSpeakerBoost !== undefined
            ? { use_speaker_boost: input.useSpeakerBoost }
            : {}),
        }),
      }
    );
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const detail = (data && data.detail && (data.detail.message || data.detail)) || 'unknown error';
      throw new Error(`elevenlabs: edit voice settings failed (${res.status}): ${detail}`);
    }
    return { voiceId: input.voiceId, updated: true, status: (data && data.status) || 'ok' };
  },
};
