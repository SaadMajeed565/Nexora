// OpenAI — Create completion. Self-contained: only requires openai + zod.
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
  name: 'Create completion',
  write: false,
  description: 'Runs a legacy text completion with an OpenAI completions model.',
  input: z.object({
    prompt: z.string().min(1, 'A prompt is required'),
    model: z.string().min(1, 'A model is required').optional().default('gpt-3.5-turbo-instruct'),
    maxTokens: z.number().int().min(1).max(4096).optional(),
    temperature: z.number().min(0).max(2).optional(),
  }),
  run: async (credentials, input) => {
    const client = getClient(credentials);
    const res = await client.completions.create({
      model: input.model,
      prompt: input.prompt,
      ...(input.maxTokens !== undefined ? { max_tokens: input.maxTokens } : {}),
      ...(input.temperature !== undefined ? { temperature: input.temperature } : {}),
    });
    const choice = (res.choices || [])[0] || {};
    return {
      text: choice.text || '',
      model: res.model || input.model,
      usage: res.usage || null,
    };
  },
};
