// Mailchimp — Add subscriber. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Add subscriber',
  write: true,
  description: 'Adds a member to a Mailchimp audience.',
  input: z.object({
    listId: z.string().min(1, 'A list ID is required'),
    email: z.string().email('A valid email is required'),
    status: z.string().default('subscribed'),
    firstName: z.string().optional(),
    lastName: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const { base, auth } = getCredentials(credentials);
    const mergeFields = {};
    if (input.firstName) mergeFields.FNAME = input.firstName;
    if (input.lastName) mergeFields.LNAME = input.lastName;
    const res = await fetch(`${base}/lists/${encodeURIComponent(input.listId)}/members`, {
      method: 'POST',
      headers: {
        Authorization: auth,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email_address: input.email,
        status: input.status,
        ...(Object.keys(mergeFields).length ? { merge_fields: mergeFields } : {}),
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`mailchimp: add subscriber failed (${res.status}): ${(data && (data.detail || data.title)) || 'unknown error'}`);
    }
    return {
      id: data.id,
      email: data.email_address,
      status: data.status,
    };
  },
};
