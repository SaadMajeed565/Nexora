// WhatsApp — Read incoming messages. Self-contained: only requires zod.
// Copyable verbatim into a generated agent project — no Nexora backend
// imports, no sibling tool files. This is a pure parser for the webhook
// payload Meta posts when a customer replies; it needs no credentials and
// never reads process.env.
//
// Expected input: the webhook payload object Meta sends.
const { z } = require('zod');

module.exports = {
  toolkit: 'whatsapp',
  name: 'Read incoming messages',
  write: false,
  description:
    'Parses a WhatsApp webhook payload (what Meta posts when a customer replies) into a list of messages. No credentials needed — this is a pure parser.',
  input: z.object({
    payload: z.record(z.any()),
  }),
  outputSchema: z.object({
    messages: z.array(
      z.object({
        from: z.string().optional(),
        messageId: z.string().optional(),
        timestamp: z.string().optional(),
        type: z.string().optional(),
        text: z.string(),
      })
    ),
  }),
  run: async (_credentials, input) => {
    // Guard the payload dereference: callers on the generated-agent runner
    // path invoke run() without zod parsing first, so a missing/malformed
    // payload must fail with a named error, not a raw TypeError.
    if (!input || !input.payload || typeof input.payload !== 'object' || Array.isArray(input.payload)) {
      throw new Error('whatsapp: a webhook payload with entry[] is required');
    }
    const messages = [];
    const entries = Array.isArray(input.payload.entry) ? input.payload.entry : [];
    for (const entry of entries) {
      const changes = Array.isArray(entry && entry.changes) ? entry.changes : [];
      for (const change of changes) {
        const value = (change && change.value) || {};
        const incoming = Array.isArray(value.messages) ? value.messages : [];
        for (const m of incoming) {
          messages.push({
            from: m.from,
            messageId: m.id,
            timestamp: m.timestamp,
            type: m.type,
            text: m.text ? m.text.body : m.type === 'text' ? '' : `[${m.type}]`,
          });
        }
      }
    }
    return { messages };
  },
};
