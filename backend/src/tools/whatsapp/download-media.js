// WhatsApp — Download media. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Download media',
  write: false,
  description: 'Downloads WhatsApp media by id and returns it base64-encoded.',
  input: z.object({
    mediaId: z.string().min(1, 'A media id is required'),
  }),
  outputSchema: z.object({
    mediaId: z.string(),
    mimeType: z.string().nullable(),
    size: z.number(),
    dataBase64: z.string(),
  }),
  run: async (credentials, input) => {
    const { token } = getCredentials(credentials);
    const metaRes = await fetch(`https://graph.facebook.com/${GRAPH_API_VERSION}/${input.mediaId}`, { headers: { Authorization: 'Bearer ' + token } });
    const meta = await metaRes.json().catch(() => null);
    if (!metaRes.ok || !meta || !meta.url) throw new Error(`whatsapp: media lookup failed (${metaRes.status}): ${meta && meta.error ? meta.error.message : 'no download url'}`);
    const fileRes = await fetch(meta.url, { headers: { Authorization: 'Bearer ' + token } });
    if (!fileRes.ok) throw new Error(`whatsapp: media download failed (${fileRes.status})`);
    const buf = Buffer.from(await fileRes.arrayBuffer());
    return { mediaId: input.mediaId, mimeType: meta.mime_type || null, size: buf.length, dataBase64: buf.toString('base64') };
  },
};
