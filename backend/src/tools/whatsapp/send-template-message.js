// WhatsApp — Send template message. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Send template message',
  write: true,
  description: 'Sends an approved WhatsApp template message (for business-initiated conversations).',
  input: z.object({
    to: z.string().min(1, 'A recipient phone number is required (country code, no +)'),
    templateName: z.string().min(1, 'An approved template name is required'),
    languageCode: z.string().min(2).optional().default('en_US'),
    bodyParameters: z.array(z.string()).optional(),
  }),
  outputSchema: z.object({
    messageId: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const components = input.bodyParameters && input.bodyParameters.length ? [{ type: 'body', parameters: input.bodyParameters.map((t) => ({ type: 'text', text: t })) }] : undefined;
    const data = await waPost(credentials, { messaging_product: 'whatsapp', recipient_type: 'individual', to: input.to, type: 'template', template: { name: input.templateName, language: { code: input.languageCode }, ...(components ? { components } : {}) } });
    return { messageId: data.messages && data.messages[0] && data.messages[0].id };
  },
};
