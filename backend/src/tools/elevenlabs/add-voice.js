// ElevenLabs — Add voice. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Add voice',
  write: true,
  description: 'Creates a new cloned ElevenLabs voice from base64-encoded audio samples (instant voice cloning).',
  input: z.object({
    name: z.string().min(1, 'A voice name is required'),
    files: z
      .array(
        z.object({
          contentBase64: z.string().min(1, 'Base64-encoded audio content is required'),
          filename: z.string().min(1, 'A filename is required').optional().default('sample.mp3'),
        })
      )
      .min(1, 'At least one audio sample is required'),
    description: z.string().min(1, 'A description is required').optional(),
  }),
  run: async (credentials, input) => {
    const { apiKey } = getCredentials(credentials);
    const form = new FormData();
    form.append('name', input.name);
    if (input.description) form.append('description', input.description);
    for (const f of input.files) {
      form.append('files', new Blob([Buffer.from(f.contentBase64, 'base64')]), f.filename);
    }
    const res = await fetch('https://api.elevenlabs.io/v1/voices/add', {
      method: 'POST',
      headers: { 'xi-api-key': apiKey },
      body: form,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const detail = (data && data.detail && (data.detail.message || data.detail)) || 'unknown error';
      throw new Error(`elevenlabs: add voice failed (${res.status}): ${detail}`);
    }
    return {
      voiceId: data.voice_id,
      requiresVerification: !!data.requires_verification,
    };
  },
};
