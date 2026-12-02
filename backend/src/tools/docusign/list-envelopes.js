// DocuSign — List envelopes. Self-contained: only uses Node's built-in
// global fetch + zod — no extra SDK. Copyable verbatim into a generated
// agent project — no Nexora backend imports, no sibling tool files.
// Credentials are passed in by the caller (from the secrets store); this
// file never reads process.env and never hardcodes a key.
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
  name: 'List envelopes',
  write: false,
  description: 'Lists recent DocuSign envelopes and their statuses.',
  input: z.object({
    limit: z.number().int().min(1).max(100).optional().default(20),
    fromDate: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const { accessToken, base } = getBase(credentials);
    const fromDate =
      input.fromDate || new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const res = await fetch(`${base}/envelopes?from_date=${encodeURIComponent(fromDate)}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(
        `docusign: list envelopes failed (${res.status}): ${(data && (data.message || data.errorDetails)) || 'unknown error'}`
      );
    }
    const envelopes = ((data && data.envelopes) || []).slice(0, input.limit).map((e) => ({
      envelopeId: e.envelopeId,
      status: e.status,
      subject: e.emailSubject || null,
      sentDateTime: e.sentDateTime || null,
    }));
    return { envelopes, count: envelopes.length };
  },
};
