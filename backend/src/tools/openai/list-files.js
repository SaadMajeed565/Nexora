// OpenAI — List files. Self-contained: only requires openai + zod.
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
  name: 'List files',
  write: false,
  description: 'Lists files stored in OpenAI Files, optionally filtered by purpose.',
  input: z.object({
    purpose: z
      .enum(['assistants', 'batch', 'fine-tune', 'vision', 'user_data', 'evals'])
      .optional(),
  }),
  run: async (credentials, input) => {
    const client = getClient(credentials);
    const res = await client.files.list(input.purpose ? { purpose: input.purpose } : {});
    const files = (res.data || []).map((f) => ({
      id: f.id,
      filename: f.filename,
      bytes: f.bytes || null,
      purpose: f.purpose || null,
      createdAt: f.created_at || null,
    }));
    return { files, count: files.length };
  },
};
