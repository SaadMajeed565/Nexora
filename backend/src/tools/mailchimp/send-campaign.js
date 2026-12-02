// Mailchimp — Send campaign. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { apiKey } (apiKey = Mailchimp API key; its suffix after the last "-" is the datacenter, e.g. us21).
const { z } = require('zod');

function getCredentials(credentials) {
  const { apiKey } = credentials || {};
  if (!apiKey) {
    throw new Error('mailchimp: credentials are required (apiKey)');
  }
  const dc = apiKey.slice(apiKey.lastIndexOf('-') + 1);
  const base = `https://${dc}.api.mailchimp.com/3.0`;
  const auth = `Basic ${Buffer.from(`anystring:${apiKey}`).toString('base64')}`;
  return { apiKey, base, auth };
}

module.exports = {
  toolkit: 'mailchimp',
  name: 'Send campaign',
  write: true,
  description: 'Sends an existing Mailchimp campaign immediately.',
  input: z.object({
    campaignId: z.string().min(1, 'A campaign ID is required'),
  }),
  run: async (credentials, input) => {
    const { base, auth } = getCredentials(credentials);
    const res = await fetch(`${base}/campaigns/${encodeURIComponent(input.campaignId)}/actions/send`, {
      method: 'POST',
      headers: {
        Authorization: auth,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({}),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      throw new Error(`mailchimp: send campaign failed (${res.status}): ${(data && (data.detail || data.title)) || 'unknown error'}`);
    }
    return { sent: true, id: input.campaignId };
  },
};
