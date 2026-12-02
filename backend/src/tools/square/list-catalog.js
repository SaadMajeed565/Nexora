// Square — List catalog. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { accessToken, sandbox } (sandbox optional boolean; accessToken from the Square developer dashboard).
const { z } = require('zod');

function getCredentials(credentials) {
  const { accessToken, sandbox } = credentials || {};
  if (!accessToken) {
    throw new Error('square: credentials are required (accessToken)');
  }
  const base = sandbox ? 'https://connect.squareupsandbox.com' : 'https://connect.squareup.com';
  return { accessToken, base };
}

function squareError(action, res, data) {
  const first = data && data.errors && data.errors[0];
  return new Error(`square: ${action} failed (${res.status}): ${(first && (first.detail || first.code)) || 'unknown error'}`);
}

module.exports = {
  toolkit: 'square',
  name: 'List catalog',
  write: false,
  description: 'Lists Square catalog objects (items, categories, taxes).',
  input: z.object({
    types: z.string().optional().default('ITEM'),
        limit: z.number().int().min(1).max(1000).optional().default(100),
  }),
  run: async (credentials, input) => {
    const { accessToken, base } = getCredentials(credentials);
    // Square ListCatalog has NO limit parameter (only cursor, types,
    // catalog_version; page size is fixed at 100) — do not send one.
    // The caller's limit is applied locally to the returned page below.
    const res = await fetch(`${base}/v2/catalog/list?types=${encodeURIComponent(input.types)}`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        'Square-Version': '2024-06-04',
      },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw squareError('list catalog', res, data);
    const objects = (data.objects || []).slice(0, input.limit).map((o) => ({ id: o.id, type: o.type, name: (o.item_data && o.item_data.name) || (o.category_data && o.category_data.name) || null }));
    return { objects, count: objects.length };
  },
};
