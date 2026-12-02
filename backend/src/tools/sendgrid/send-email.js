// SendGrid — Send email. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { apiKey } (apiKey = SendGrid API key).
const { z } = require('zod');

function getCredentials(credentials) {
  const { apiKey } = credentials || {};
  if (!apiKey) {
    throw new Error('sendgrid: credentials are required (apiKey)');
  }
  return { apiKey, base: 'https://api.sendgrid.com/v3' };
}

module.exports = {
  toolkit: 'sendgrid',
  name: 'Send email',
  write: true,
  description: 'Sends an email through SendGrid.',
  input: z.object({
    to: z.string().email('A valid recipient email is required'),
    subject: z.string().min(1, 'A subject is required'),
    text: z.string().min(1, 'Email text content is required'),
    from: z.string().email('A valid sender email is required'),
    html: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const { apiKey, base } = getCredentials(credentials);
    const content = [{ type: 'text/plain', value: input.text }];
    if (input.html) content.push({ type: 'text/html', value: input.html });
    const res = await fetch(`${base}/mail/send`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        personalizations: [{ to: [{ email: input.to }] }],
        from: { email: input.from },
        subject: input.subject,
        content,
      }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      const first = data && data.errors && data.errors[0];
      throw new Error(`sendgrid: send email failed (${res.status}): ${(first && first.message) || 'unknown error'}`);
    }
    // Success is HTTP 202 with an empty body — nothing to parse.
    return { sent: true, to: input.to };
  },
};
