// OpenAI — Upload file. Self-contained: only requires openai + zod.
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
  name: 'Upload file',
  write: true,
  description: 'Uploads a base64-encoded file to OpenAI Files storage.',
  input: z.object({
    contentBase64: z.string().min(1, 'Base64-encoded file content is required'),
    filename: z.string().min(1, 'A filename is required').optional().default('data.jsonl'),
    purpose: z
      .enum(['assistants', 'batch', 'fine-tune', 'vision', 'user_data', 'evals'])
      .optional()
      .default('assistants'),
  }),
  run: async (credentials, input) => {
    const client = getClient(credentials);
    const file = await OpenAI.toFile(
      Buffer.from(input.contentBase64, 'base64'),
      input.filename
    );
    const res = await client.files.create({ file, purpose: input.purpose });
    return {
      id: res.id,
      filename: res.filename || input.filename,
      bytes: res.bytes || null,
      purpose: res.purpose || input.purpose,
      status: res.status || null,
    };
  },
};
