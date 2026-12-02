// ElevenLabs — Text to speech. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Text to speech',
  write: false,
  description: 'Converts text to spoken audio (MP3, base64) with an ElevenLabs voice.',
  input: z.object({
    text: z.string().min(1, 'Text is required'),
    voiceId: z.string().optional().default('21m00Tcm4TlvDq8ikWAM'),
  }),
  run: async (credentials, input) => {
    const { apiKey } = getCredentials(credentials);
    const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(input.voiceId)}`, {
      method: 'POST',
      headers: {
        'xi-api-key': apiKey,
        'Content-Type': 'application/json',
        Accept: 'audio/mpeg',
      },
      body: JSON.stringify({ text: input.text, model_id: 'eleven_multilingual_v2' }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      const detail = (data && data.detail && (data.detail.message || data.detail)) || 'unknown error';
      throw new Error(`elevenlabs: text to speech failed (${res.status}): ${detail}`);
    }
    const audio = Buffer.from(await res.arrayBuffer());
    return {
      contentBase64: audio.toString('base64'),
      contentType: 'audio/mpeg',
    };
  },
};
