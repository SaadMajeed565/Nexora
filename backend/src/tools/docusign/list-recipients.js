// DocuSign — List recipients. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { accessToken, accountId, baseUrl } (accessToken = DocuSign OAuth access token; baseUrl = the account's API base, e.g. https://demo.docusign.net/restapi or https://app.docusign.com/restapi).
const { z } = require('zod');

function getBase(credentials) {
  const { accessToken, accountId, baseUrl } = credentials || {};
  if (!accessToken || !accountId || !baseUrl) {
    throw new Error('docusign: credentials are required (accessToken, accountId, baseUrl)');
  }
  const cleanBaseUrl = String(baseUrl).replace(/\/+$/, '');
  return { accessToken, base: `${cleanBaseUrl}/v2.1/accounts/${accountId}` };
}

function docusignError(action, res, data) {
  return new Error(`docusign: ${action} failed (${res.status}): ${(data && (data.message || data.errorDetails)) || 'unknown error'}`);
}

module.exports = {
  toolkit: 'docusign',
  name: 'List recipients',
  write: false,
  description: 'Lists the recipients (signers) of a DocuSign envelope and their signing status.',
  input: z.object({
    envelopeId: z.string().min(1, 'An envelope ID is required'),
  }),
  run: async (credentials, input) => {
    const { accessToken, base } = getBase(credentials);
    const res = await fetch(`${base}/envelopes/${encodeURIComponent(input.envelopeId)}/recipients`, { headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' }, });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw docusignError('list recipients', res, data);
    const signers = ((data && data.signers) || []).map((s) => ({ recipientId: s.recipientId || null, name: s.name || null, email: s.email || null, status: s.status || null }));
    return { signers, count: signers.length };
  },
};
