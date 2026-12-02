// Anthropic — List models. Self-contained: only requires @anthropic-ai/sdk + zod.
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
  name: 'List models',
  write: false,
  description: 'Lists the Claude models available to the Anthropic account.',
  input: z.object({
    limit: z.number().int().min(1).max(1000).optional(),
  }),
  run: async (credentials, input) => {
    const client = getClient(credentials);
    const res = await client.models.list(input.limit ? { limit: input.limit } : {});
    const models = (res.data || []).map((m) => ({
      id: m.id,
      displayName: m.display_name || null,
      createdAt: m.created_at || null,
    }));
    return { models, count: models.length };
  },
};
