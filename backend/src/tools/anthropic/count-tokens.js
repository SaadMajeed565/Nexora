// Anthropic — Count tokens. Self-contained: only requires @anthropic-ai/sdk + zod.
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
  name: 'Count tokens',
  write: false,
  description: 'Counts the input tokens a message would use on a Claude model.',
  input: z.object({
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
  }),
  run: async (credentials, input) => {
    const client = getClient(credentials);
    const res = await client.messages.countTokens({
      model: input.model,
      messages: input.messages,
      ...(input.system ? { system: input.system } : {}),
    });
    return { inputTokens: res.input_tokens, model: input.model };
  },
};
