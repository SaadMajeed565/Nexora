// The pipeline's model access: the same provider setup as Module 2
// (Vercel AI SDK + @ai-sdk/google, GEMINI_API_KEY from the backend
// environment — Nexora's PLATFORM key, used to RUN the pipeline;
// generated agents never see it, they use their operator's own key).
// Which Gemini model runs is decided by the model router (Phase 2E):
// the agent's own override wins, then the platform routing table for
// the calling stage's task, then the platform default.
// Structured output goes through generateText + Output.object, exactly
// like blueprint.service.js, and the result is re-validated against the
// caller's zod schema so a malformed generation fails loudly here
// instead of confusing a later stage.
const { generateText, Output } = require('ai');
const { createGoogleGenerativeAI } = require('@ai-sdk/google');
const { resolveModel } = require('../modelRouter.service');

async function generateStructured({ system, prompt, schema, task, agent }) {
  if (!process.env.GEMINI_API_KEY) {
    const err = new Error('AI service not configured: set GEMINI_API_KEY in backend/.env');
    err.status = 503;
    err.code = 'MODEL_NOT_CONFIGURED';
    throw err;
  }
  const google = createGoogleGenerativeAI({ apiKey: process.env.GEMINI_API_KEY });
  const model = resolveModel({ task: task || 'builder', agent });
  const { output } = await generateText({
    model: google(model),
    output: Output.object({ schema }),
    system,
    prompt,
  });
  return schema.parse(output);
}

module.exports = { generateStructured };
