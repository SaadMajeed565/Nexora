// WhatsApp — Mark as read. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { token, phoneNumberId } (token = WhatsApp Business API access token, phoneNumberId = the sender phone number id from the Meta developer dashboard.)
const { z } = require('zod');

const GRAPH_API_VERSION = 'v21.0';

function getCredentials(credentials) {
  const { token, phoneNumberId } = credentials || {};
  if (!token || !phoneNumberId) {
    throw new Error('whatsapp: credentials are required (token, phoneNumberId)');
  }
  return { token, phoneNumberId };
}

async function waPost(credentials, payload) {
  const { token, phoneNumberId } = getCredentials(credentials);
  const res = await fetch(
    `https://graph.facebook.com/${GRAPH_API_VERSION}/${phoneNumberId}/messages`,
    {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    }
  );
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(
      `whatsapp: send failed (${res.status}): ${data && data.error ? data.error.message : JSON.stringify(data)}`
    );
  }
  return data;
}

module.exports = {
  toolkit: 'whatsapp',
  name: 'Mark as read',
  write: true,
  description: 'Marks an incoming WhatsApp message as read (blue ticks).',
  input: z.object({
    messageId: z.string().min(1, 'An incoming message id (wamid) is required'),
  }),
  outputSchema: z.object({
    success: z.boolean(),
    messageId: z.string(),
  }),
  run: async (credentials, input) => {
    const data = await waPost(credentials, { messaging_product: 'whatsapp', status: 'read', message_id: input.messageId });
    return { success: data.success !== false, messageId: input.messageId };
  },
};
