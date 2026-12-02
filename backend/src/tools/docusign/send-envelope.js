// DocuSign — Send envelope. Self-contained: only uses Node's built-in global
// fetch + zod — no extra SDK. Copyable verbatim into a generated agent
// project — no Nexora backend imports, no sibling tool files. Credentials
// are passed in by the caller (from the secrets store); this file never
// reads process.env and never hardcodes a key.
//
// Expected credentials: { accessToken, accountId, baseUrl } (accessToken =
// DocuSign OAuth access token; baseUrl = the account's API base, e.g.
// https://demo.docusign.net/restapi or https://app.docusign.com/restapi).
const { z } = require('zod');

function getBase(credentials) {
  const { accessToken, accountId, baseUrl } = credentials || {};
  if (!accessToken || !accountId || !baseUrl) {
    throw new Error('docusign: credentials are required (accessToken, accountId, baseUrl)');
  }
  const cleanBaseUrl = String(baseUrl).replace(/\/+$/, '');
  return { accessToken, base: `${cleanBaseUrl}/v2.1/accounts/${accountId}` };
}

module.exports = {
  toolkit: 'docusign',
  name: 'Send envelope',
  write: true,
  description: 'Sends a DocuSign envelope from a template to a signer.',
  input: z.object({
    templateId: z.string().min(1, 'A template ID is required'),
    signerEmail: z.string().email('A valid signer email is required'),
    signerName: z.string().min(1, 'A signer name is required'),
    roleName: z.string().optional().default('Signer'),
    subject: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const { accessToken, base } = getBase(credentials);
    const res = await fetch(`${base}/envelopes`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        templateId: input.templateId,
        ...(input.subject ? { emailSubject: input.subject } : {}),
        templateRoles: [
          { email: input.signerEmail, name: input.signerName, roleName: input.roleName },
        ],
        status: 'sent',
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(
        `docusign: send envelope failed (${res.status}): ${(data && (data.message || data.errorDetails)) || 'unknown error'}`
      );
    }
    return { envelopeId: data.envelopeId, status: data.status };
  },
};
