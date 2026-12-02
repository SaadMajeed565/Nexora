// Model access for a generated agent: the OPERATOR's own Gemini key,
// never a Nexora platform key. A generated agent is standalone — it runs
// on the key of whoever deployed it, read from the project's own .env
// (GEMINI_API_KEY, optionally GEMINI_MODEL). With no key the agent still
// runs: getModel() returns null and the runner degrades to talk-only
// mode (tools still execute; only reply composition is unavailable).
// Nothing here throws at require time, key or no key.
const { generateText, Output } = require('ai');
const { createGoogleGenerativeAI } = require('@ai-sdk/google');

const DEFAULT_MODEL = 'gemini-2.5-flash';

// Returns null when no key is configured, else a small wrapper with the
// two shapes the runner needs. The env is read on every call (not at
// require time) so the answer always reflects the current process env.
// The Google client is created per getModel() call and captured by the
// returned closures — cheap, and it keeps the key handling in one place.
function getModel() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  const modelId = process.env.GEMINI_MODEL || DEFAULT_MODEL;
  // Optional GEMINI_BASE_URL overrides the provider endpoint. Default
  // behaviour is identical when it is unset; the override exists as a
  // testability hook so the Tester can point the agent at a stub model
  // server instead of the real Gemini API.
  const baseURL = process.env.GEMINI_BASE_URL;
  const google = baseURL
    ? createGoogleGenerativeAI({ apiKey, baseURL })
    : createGoogleGenerativeAI({ apiKey });

  return {
    // Plain reply text for a system prompt + user prompt pair.
    async generateText({ system, prompt }) {
      const { text } = await generateText({
        model: google(modelId),
        system,
        prompt,
      });
      return text;
    },

    // Structured output validated against the caller's zod schema.
    // AI SDK v7: generateObject is deprecated — structured output goes
    // through generateText with an Output.object setting (same pattern
    // as Nexora's blueprint service).
    async generateObject({ system, prompt, schema }) {
      const { output } = await generateText({
        model: google(modelId),
        system,
        prompt,
        output: Output.object({ schema }),
      });
      return output;
    },
  };
}

module.exports = { getModel };
