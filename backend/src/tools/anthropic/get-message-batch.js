// Anthropic — Get message batch. Self-contained: only requires @anthropic-ai/sdk + zod.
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
  name: 'Get message batch',
  write: false,
  description: 'Retrieves one Anthropic Message Batch and its processing status.',
  input: z.object({
    batchId: z.string().min(1, 'A batch id is required'),
  }),
  run: async (credentials, input) => {
    const client = getClient(credentials);
    const res = await client.messages.batches.retrieve(input.batchId);
    return {
      id: res.id,
      processingStatus: res.processing_status || null,
      createdAt: res.created_at || null,
      expiresAt: res.expires_at || null,
      endedAt: res.ended_at || null,
      resultsUrl: res.results_url || null,
      requestCounts: res.request_counts || null,
    };
  },
};
