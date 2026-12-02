// Hugging Face — Zero-shot classify. Self-contained: only uses Node's built-in
// global fetch + zod — no extra SDK. Copyable verbatim into a generated
// agent project — no Nexora backend imports, no sibling tool files.
// Credentials are passed in by the caller (from the secrets store); this
// file never reads process.env and never hardcodes a key.
//
// Expected credentials: { apiKey } (a Hugging Face access token).
const { z } = require('zod');

function getCredentials(credentials) {
  const { apiKey } = credentials || {};
  if (!apiKey) {
    throw new Error('huggingface: credentials are required (apiKey)');
  }
  return { apiKey };
}

module.exports = {
  toolkit: 'huggingface',
  name: 'Zero-shot classify',
  write: false,
  description: 'Classifies text against caller-supplied labels with a Hugging Face zero-shot model.',
  input: z.object({
    model: z.string().min(1, 'A model is required'),
    text: z.string().min(1, 'Text is required'),
    candidateLabels: z
      .array(z.string().min(1, 'A label is required'))
      .min(1, 'At least one candidate label is required'),
  }),
  run: async (credentials, input) => {
    const { apiKey } = getCredentials(credentials);
    const res = await fetch(
      `https://router.huggingface.co/hf-inference/models/${input.model}`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          inputs: input.text,
          parameters: { candidate_labels: input.candidateLabels },
        }),
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(
        `huggingface: zero-shot classify failed (${res.status}): ${typeof data.error === 'string' ? data.error : 'unknown error'}`
      );
    }
    // The Inference Providers API specification returns an array of
    // { label, score } objects; the legacy Inference API returned a single
    // { sequence, labels, scores } object. Accept both shapes.
    let labels;
    if (Array.isArray(data)) {
      labels = data.map((l) => ({ label: l.label, score: l.score }));
    } else {
      labels = (data.labels || []).map((label, i) => ({
        label,
        score: (data.scores || [])[i],
      }));
    }
    return { labels, topLabel: labels[0] || null, model: input.model };
  },
};
