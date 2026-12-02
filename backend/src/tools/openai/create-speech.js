// OpenAI — Text to speech. Self-contained: only requires openai + zod.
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

const CONTENT_TYPES = {
  mp3: 'audio/mpeg',
  opus: 'audio/opus',
  aac: 'audio/aac',
  flac: 'audio/flac',
  wav: 'audio/wav',
  pcm: 'audio/pcm',
};

module.exports = {
  toolkit: 'openai',
  name: 'Text to speech',
  write: false,
  description: 'Converts text to spoken audio (base64) with an OpenAI speech model.',
  input: z.object({
    text: z.string().min(1, 'Text is required'),
    model: z.string().min(1, 'A model is required').optional().default('tts-1'),
    voice: z
      .enum(['alloy', 'ash', 'ballad', 'coral', 'echo', 'fable', 'onyx', 'nova', 'sage', 'shimmer', 'verse'])
      .optional()
      .default('alloy'),
    responseFormat: z.enum(['mp3', 'opus', 'aac', 'flac', 'wav', 'pcm']).optional().default('mp3'),
  }),
  run: async (credentials, input) => {
    const client = getClient(credentials);
    const res = await client.audio.speech.create({
      model: input.model,
      voice: input.voice,
      input: input.text,
      response_format: input.responseFormat,
    });
    const audio = Buffer.from(await res.arrayBuffer());
    return {
      contentBase64: audio.toString('base64'),
      contentType: CONTENT_TYPES[input.responseFormat] || 'audio/mpeg',
    };
  },
};
