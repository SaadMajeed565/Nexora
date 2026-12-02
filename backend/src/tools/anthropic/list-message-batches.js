// Anthropic — List message batches. Self-contained: only requires @anthropic-ai/sdk + zod.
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
  name: 'List message batches',
  write: false,
  description: 'Lists the Anthropic Message Batches on the account.',
  input: z.object({
    limit: z.number().int().min(1).max(100).optional(),
  }),
  run: async (credentials, input) => {
    const client = getClient(credentials);
    const res = await client.messages.batches.list(input.limit ? { limit: input.limit } : {});
    const batches = (res.data || []).map((b) => ({
      id: b.id,
      processingStatus: b.processing_status || null,
      createdAt: b.created_at || null,
    }));
    return { batches, count: batches.length };
  },
};
