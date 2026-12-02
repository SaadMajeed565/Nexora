// ElevenLabs — Speech to text. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Speech to text',
  write: false,
  description: 'Transcribes a base64-encoded audio file to text with ElevenLabs Scribe.',
  input: z.object({
    contentBase64: z.string().min(1, 'Base64-encoded audio content is required'),
    filename: z.string().min(1, 'A filename is required').optional().default('audio.mp3'),
    modelId: z.string().min(1, 'A model id is required').optional().default('scribe_v1'),
    languageCode: z.string().min(2, 'A language code is required').optional(),
  }),
  run: async (credentials, input) => {
    const { apiKey } = getCredentials(credentials);
    const form = new FormData();
    form.append('model_id', input.modelId);
    form.append(
      'file',
      new Blob([Buffer.from(input.contentBase64, 'base64')]),
      input.filename
    );
    if (input.languageCode) form.append('language_code', input.languageCode);
    const res = await fetch('https://api.elevenlabs.io/v1/speech-to-text', {
      method: 'POST',
      headers: { 'xi-api-key': apiKey },
      body: form,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const detail = (data && data.detail && (data.detail.message || data.detail)) || 'unknown error';
      throw new Error(`elevenlabs: speech to text failed (${res.status}): ${detail}`);
    }
    return {
      text: data.text || '',
      languageCode: data.language_code || null,
      languageProbability: data.language_probability || null,
    };
  },
};
