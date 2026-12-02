// OpenAI — List models. Self-contained: only requires openai + zod.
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
  name: 'List models',
  write: false,
  description: 'Lists the models available to the OpenAI account.',
  input: z.object({}),
  run: async (credentials) => {
    const client = getClient(credentials);
    const res = await client.models.list();
    const models = (res.data || []).map((m) => ({
      id: m.id,
      ownedBy: m.owned_by || null,
      created: m.created || null,
    }));
    return { models, count: models.length };
  },
};
