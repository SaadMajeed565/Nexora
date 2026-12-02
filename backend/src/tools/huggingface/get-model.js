// Hugging Face — Get model. Self-contained: only uses Node's built-in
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
  name: 'Get model',
  write: false,
  description: 'Retrieves one model from the Hugging Face Hub by its id.',
  input: z.object({
    modelId: z.string().min(1, 'A model id is required'),
  }),
  run: async (credentials, input) => {
    const { apiKey } = getCredentials(credentials);
    const path = input.modelId.split('/').map(encodeURIComponent).join('/');
    const res = await fetch(`https://huggingface.co/api/models/${path}`, {
      headers: { Authorization: `Bearer ${apiKey}`, accept: 'application/json' },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(
        `huggingface: get model failed (${res.status}): ${typeof data.error === 'string' ? data.error : 'unknown error'}`
      );
    }
    return {
      id: data.id,
      task: data.pipeline_tag || null,
      library: data.library_name || null,
      downloads: data.downloads || 0,
      likes: data.likes || 0,
      private: !!data.private,
    };
  },
};
