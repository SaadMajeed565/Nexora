// OpenAI — Retrieve model. Self-contained: only requires openai + zod.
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
  name: 'Retrieve model',
  write: false,
  description: 'Retrieves one OpenAI model by its id.',
  input: z.object({
    modelId: z.string().min(1, 'A model id is required'),
  }),
  run: async (credentials, input) => {
    const client = getClient(credentials);
    const res = await client.models.retrieve(input.modelId);
    return {
      id: res.id,
      ownedBy: res.owned_by || null,
      created: res.created || null,
    };
  },
};
