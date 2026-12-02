// OpenAI — Transcribe audio. Self-contained: only requires openai + zod.
// Copyable verbatim into a generated agent project — no Nexora backend
// imports, no sibling tool files. Credentials are passed in by the caller
// (from the secrets store); this file never reads process.env and never
// hardcodes a key.
//
// Expected credentials: { apiKey } (an OpenAI API key).
const OpenAI = require('openai');
const { z } = require('zod');

function getClient(credentials) {
  const { apiKey } = credentials || {};
  if (!apiKey) {
    throw new Error('openai: credentials are required (apiKey)');
  }
  return new OpenAI({ apiKey });
}

module.exports = {
  toolkit: 'openai',
  name: 'Transcribe audio',
  write: false,
  description: 'Transcribes a base64-encoded audio file to text with Whisper.',
  input: z.object({
    contentBase64: z.string().min(1, 'Base64-encoded audio content is required'),
    filename: z.string().optional().default('audio.mp3'),
    model: z.string().optional().default('whisper-1'),
    language: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const client = getClient(credentials);
    const file = await OpenAI.toFile(
      Buffer.from(input.contentBase64, 'base64'),
      input.filename
    );
    const res = await client.audio.transcriptions.create({
      file,
      model: input.model,
      ...(input.language ? { language: input.language } : {}),
    });
    return { text: res.text };
  },
};
