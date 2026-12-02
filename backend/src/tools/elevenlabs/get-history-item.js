// ElevenLabs — Get history item. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { apiKey } (an ElevenLabs API key).
const { z } = require('zod');

function getCredentials(credentials) {
  const { apiKey } = credentials || {};
  if (!apiKey) {
    throw new Error('elevenlabs: credentials are required (apiKey)');
  }
  return { apiKey };
}

module.exports = {
  toolkit: 'elevenlabs',
  name: 'Get history item',
  write: false,
  description: 'Retrieves one ElevenLabs history item by its id.',
  input: z.object({
    historyItemId: z.string().min(1, 'A history item id is required'),
  }),
  run: async (credentials, input) => {
    const { apiKey } = getCredentials(credentials);
    const res = await fetch(
      `https://api.elevenlabs.io/v1/history/${encodeURIComponent(input.historyItemId)}`,
      { headers: { 'xi-api-key': apiKey, accept: 'application/json' } }
    );
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const detail = (data && data.detail && (data.detail.message || data.detail)) || 'unknown error';
      throw new Error(`elevenlabs: get history item failed (${res.status}): ${detail}`);
    }
    return {
      historyItemId: data.history_item_id,
      voiceId: data.voice_id || null,
      voiceName: data.voice_name || null,
      text: data.text || '',
      dateUnix: data.date_unix || null,
      characterCount: data.character_count_change_to || null,
      modelId: data.model_id || null,
      state: data.state || null,
    };
  },
};
