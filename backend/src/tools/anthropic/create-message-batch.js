// Anthropic — Create message batch. Self-contained: only requires @anthropic-ai/sdk + zod.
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
  name: 'Create message batch',
  write: true,
  description: 'Creates an Anthropic Message Batch of asynchronous message requests.',
  input: z.object({
    requests: z
      .array(
        z.object({
          customId: z.string().min(1, 'A custom id is required'),
          model: z
            .string()
            .min(1, 'A model is required')
            .optional()
            .default('claude-sonnet-4-5'),
          messages: z
            .array(
              z.object({
                role: z.enum(['user', 'assistant']),
                content: z.string().min(1, 'Message content is required'),
              })
            )
            .min(1, 'At least one message is required'),
          system: z.string().min(1, 'A system prompt is required').optional(),
          maxTokens: z.number().int().min(1).max(8192).optional().default(1024),
        })
      )
      .min(1, 'At least one request is required'),
  }),
  run: async (credentials, input) => {
    const client = getClient(credentials);
    const res = await client.messages.batches.create({
      requests: input.requests.map((r) => ({
        custom_id: r.customId,
        params: {
          model: r.model,
          max_tokens: r.maxTokens,
          messages: r.messages,
          ...(r.system ? { system: r.system } : {}),
        },
      })),
    });
    return {
      id: res.id,
      processingStatus: res.processing_status || null,
      createdAt: res.created_at || null,
      expiresAt: res.expires_at || null,
    };
  },
};
