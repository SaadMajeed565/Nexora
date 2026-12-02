// Anthropic — Get model. Self-contained: only requires @anthropic-ai/sdk + zod.
// Copyable verbatim into a generated agent project — no Nexora backend
// imports, no sibling tool files. Credentials are passed in by the caller
// (from the secrets store); this file never reads process.env and never
// hardcodes a key.
//
// Expected credentials: { apiKey } (an Anthropic API key).
const Anthropic = require('@anthropic-ai/sdk');
const { z } = require('zod');

function getClient(credentials) {
  const { apiKey } = credentials || {};
  if (!apiKey) {
    throw new Error('anthropic: credentials are required (apiKey)');
  }
  return new Anthropic({ apiKey });
}

module.exports = {
  toolkit: 'anthropic',
  name: 'Get model',
  write: false,
  description: 'Retrieves one Claude model by its id or alias.',
  input: z.object({
    modelId: z.string().min(1, 'A model id is required'),
  }),
  run: async (credentials, input) => {
    const client = getClient(credentials);
    const res = await client.models.retrieve(input.modelId);
    return {
      id: res.id,
      displayName: res.display_name || null,
      createdAt: res.created_at || null,
    };
  },
};
