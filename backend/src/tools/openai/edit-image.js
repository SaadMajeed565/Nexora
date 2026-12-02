// OpenAI — Edit image. Self-contained: only requires openai + zod.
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
  name: 'Edit image',
  write: false,
  description: 'Edits a base64-encoded image from a text prompt with an OpenAI image model.',
  input: z.object({
    imageBase64: z.string().min(1, 'Base64-encoded image content is required'),
    filename: z.string().min(1, 'A filename is required').optional().default('image.png'),
    prompt: z.string().min(1, 'A prompt is required'),
    maskBase64: z.string().min(1, 'Base64-encoded mask content is required').optional(),
    model: z.string().min(1, 'A model is required').optional().default('gpt-image-1'),
    size: z.enum(['1024x1024', '1024x1536', '1536x1024', 'auto']).optional().default('1024x1024'),
  }),
  run: async (credentials, input) => {
    const client = getClient(credentials);
    const image = await OpenAI.toFile(
      Buffer.from(input.imageBase64, 'base64'),
      input.filename
    );
    const params = {
      model: input.model,
      image,
      prompt: input.prompt,
      size: input.size,
    };
    if (input.maskBase64) {
      params.mask = await OpenAI.toFile(
        Buffer.from(input.maskBase64, 'base64'),
        'mask.png'
      );
    }
    const res = await client.images.edit(params);
    const img = (res.data || [])[0] || {};
    return {
      url: img.url || null,
      contentBase64: img.b64_json || null,
      revisedPrompt: img.revised_prompt || null,
    };
  },
};
