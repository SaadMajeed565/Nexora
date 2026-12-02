// SendGrid — Send template email. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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

async function sgFetch(credentials, path, options) {
  const { apiKey, base } = getCredentials(credentials);
  const res = await fetch(`${base}${path}`, {
    ...(options || {}),
    headers: {
      Authorization: 'Bearer ' + apiKey,
      'Content-Type': 'application/json',
      ...((options && options.headers) || {}),
    },
  });
  return res;
}

function sgError(res, data) {
  const first = data && data.errors && data.errors[0];
  return new Error(`sendgrid: request failed (${res.status}): ${(first && first.message) || 'unknown error'}`);
}

module.exports = {
  toolkit: 'sendgrid',
  name: 'Send template email',
  write: true,
  description: 'Sends an email using a SendGrid dynamic template.',
  input: z.object({
    to: z.string().email('A valid recipient email is required'),
    from: z.string().email('A valid sender email is required'),
    templateId: z.string().min(1, 'A dynamic template id is required'),
    dynamicTemplateData: z.record(z.any()).optional(),
  }),
  run: async (credentials, input) => {
    const res = await sgFetch(credentials, '/mail/send', { method: 'POST', body: JSON.stringify({ personalizations: [{ to: [{ email: input.to }], ...(input.dynamicTemplateData ? { dynamic_template_data: input.dynamicTemplateData } : {}) }], from: { email: input.from }, template_id: input.templateId }) });
    if (!res.ok) { const data = await res.json().catch(() => null); throw sgError(res, data); }
    return { sent: true, to: input.to, templateId: input.templateId };
  },
};
