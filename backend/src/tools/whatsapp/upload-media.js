// WhatsApp — Upload media. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Upload media',
  write: true,
  description: 'Uploads media to WhatsApp and returns its media id for later sends.',
  input: z.object({
    dataBase64: z.string().min(1, 'Base64-encoded file content is required'),
    mimeType: z.string().min(1, 'A MIME type is required (e.g. image/jpeg)'),
    filename: z.string().optional(),
  }),
  outputSchema: z.object({
    mediaId: z.string(),
  }),
  run: async (credentials, input) => {
    const { token, phoneNumberId } = getCredentials(credentials);
    const bytes = Buffer.from(input.dataBase64, 'base64');
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', input.mimeType);
    form.append('file', new Blob([bytes], { type: input.mimeType }), input.filename || 'upload');
    const res = await fetch(`https://graph.facebook.com/${GRAPH_API_VERSION}/${phoneNumberId}/media`, { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: form });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`whatsapp: upload failed (${res.status}): ${data && data.error ? data.error.message : JSON.stringify(data)}`);
    return { mediaId: data.id };
  },
};
