// Mailchimp — Create campaign. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Create campaign',
  write: true,
  description: 'Creates a regular Mailchimp email campaign (draft, not sent).',
  input: z.object({
    listId: z.string().min(1, 'A list ID is required'),
    subject: z.string().min(1, 'A subject line is required'),
    fromName: z.string().min(1, 'A from name is required'),
    replyTo: z.string().email('A valid reply-to email is required'),
    title: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const { base, auth } = getCredentials(credentials);
    const res = await fetch(`${base}/campaigns`, {
      method: 'POST',
      headers: {
        Authorization: auth,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        type: 'regular',
        recipients: { list_id: input.listId },
        settings: {
          subject_line: input.subject,
          from_name: input.fromName,
          reply_to: input.replyTo,
          ...(input.title ? { title: input.title } : {}),
        },
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`mailchimp: create campaign failed (${res.status}): ${(data && (data.detail || data.title)) || 'unknown error'}`);
    }
    return {
      id: data.id,
      status: data.status,
      type: data.type || 'regular',
    };
  },
};
