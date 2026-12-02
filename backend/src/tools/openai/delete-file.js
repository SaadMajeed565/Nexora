// OpenAI — Delete file. Self-contained: only requires openai + zod.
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
  name: 'Delete file',
  write: true,
  description: 'Deletes one file from OpenAI Files storage.',
  input: z.object({
    fileId: z.string().min(1, 'A file id is required'),
  }),
  run: async (credentials, input) => {
    const client = getClient(credentials);
    const res = await client.files.delete(input.fileId);
    return { id: res.id || input.fileId, deleted: !!res.deleted };
  },
};
