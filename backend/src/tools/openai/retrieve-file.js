// OpenAI — Retrieve file. Self-contained: only requires openai + zod.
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
  name: 'Retrieve file',
  write: false,
  description: 'Retrieves the metadata of one file stored in OpenAI Files.',
  input: z.object({
    fileId: z.string().min(1, 'A file id is required'),
  }),
  run: async (credentials, input) => {
    const client = getClient(credentials);
    const res = await client.files.retrieve(input.fileId);
    return {
      id: res.id,
      filename: res.filename,
      bytes: res.bytes || null,
      purpose: res.purpose || null,
      createdAt: res.created_at || null,
      status: res.status || null,
    };
  },
};
