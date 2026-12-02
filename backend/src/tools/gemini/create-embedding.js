// Gemini — Create embedding. Self-contained: only requires @google/generative-ai + zod.
// Copyable verbatim into a generated agent project — no Nexora backend
// imports, no sibling tool files. Credentials are passed in by the caller
// (from the secrets store); this file never reads process.env and never
// hardcodes a key.
//
// Expected credentials: { apiKey } (a Google AI Studio API key).
const { GoogleGenerativeAI } = require('@google/generative-ai');
const { z } = require('zod');

function getModel(credentials, modelName) {
  const { apiKey } = credentials || {};
  if (!apiKey) {
    throw new Error('gemini: credentials are required (apiKey)');
  }
  return new GoogleGenerativeAI(apiKey).getGenerativeModel({ model: modelName });
}

module.exports = {
  toolkit: 'gemini',
  name: 'Create embedding',
  write: false,
  description: 'Creates embedding vectors for text with a Google Gemini embedding model.',
  input: z.object({
    text: z.union([
      z.string().min(1, 'Text is required'),
      z.array(z.string().min(1, 'Text is required')).min(1, 'At least one text is required'),
    ]),
    model: z.string().min(1, 'A model is required').optional().default('text-embedding-004'),
  }),
  run: async (credentials, input) => {
    const model = getModel(credentials, input.model);
    if (Array.isArray(input.text)) {
      const res = await model.batchEmbedContents({
        requests: input.text.map((t) => ({ content: { parts: [{ text: t }] } })),
      });
      const embeddings = (res.embeddings || []).map((e) => e.values || []);
      return { embedding: embeddings[0] || [], embeddings, model: input.model };
    }
    const res = await model.embedContent(input.text);
    const embedding = (res.embedding && res.embedding.values) || [];
    return { embedding, embeddings: [embedding], model: input.model };
  },
};
