// ElevenLabs — List history. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'List history',
  write: false,
  description: 'Lists past ElevenLabs text-to-speech generations (history items).',
  input: z.object({
    pageSize: z.number().int().min(1).max(1000).optional().default(100),
    voiceId: z.string().min(1, 'A voice id is required').optional(),
  }),
  run: async (credentials, input) => {
    const { apiKey } = getCredentials(credentials);
    const params = new URLSearchParams({ page_size: String(input.pageSize) });
    if (input.voiceId) params.set('voice_id', input.voiceId);
    const res = await fetch(`https://api.elevenlabs.io/v1/history?${params.toString()}`, {
      headers: { 'xi-api-key': apiKey, accept: 'application/json' },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const detail = (data && data.detail && (data.detail.message || data.detail)) || 'unknown error';
      throw new Error(`elevenlabs: list history failed (${res.status}): ${detail}`);
    }
    const items = (data.history || []).map((h) => ({
      historyItemId: h.history_item_id,
      voiceId: h.voice_id || null,
      voiceName: h.voice_name || null,
      text: h.text || '',
      dateUnix: h.date_unix || null,
      characterCount: h.character_count_change_to || null,
    }));
    return { items, count: items.length, hasMore: !!data.has_more };
  },
};
