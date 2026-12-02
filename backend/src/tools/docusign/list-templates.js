// DocuSign — List templates. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'List templates',
  write: false,
  description: 'Lists DocuSign envelope templates in the account.',
  input: z.object({}),
  run: async (credentials) => {
    const { accessToken, base } = getBase(credentials);
    const res = await fetch(`${base}/templates`, { headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' }, });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw docusignError('list templates', res, data);
    const templates = ((data && data.envelopeTemplates) || []).map((t) => ({ templateId: t.templateId, name: t.name || null }));
    return { templates, count: templates.length };
  },
};
