// Shopify — Set inventory level. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { shop, accessToken } (shop is the store domain like 'mystore.myshopify.com', accessToken is the Admin API access token).
const { z } = require('zod');

function getCredentials(credentials) {
  const { shop, accessToken } = credentials || {};
  if (!shop || !accessToken) {
    throw new Error('shopify: credentials are required (shop, accessToken)');
  }
  return { shop, accessToken };
}

function shopifyError(action, res, data) {
  const msg = data && typeof data.errors === 'string' ? data.errors : JSON.stringify((data && data.errors) || 'unknown error');
  return new Error(`shopify: ${action} failed (${res.status}): ${msg}`);
}

module.exports = {
  toolkit: 'shopify',
  name: 'Set inventory level',
  write: true,
  description: 'Sets the available inventory quantity for an item at a Shopify location.',
  input: z.object({
    locationId: z.string().min(1, 'A location ID is required'),
        inventoryItemId: z.string().min(1, 'An inventory item ID is required'),
        available: z.number().int().min(0, 'Available quantity cannot be negative'),
  }),
  run: async (credentials, input) => {
    const { shop, accessToken } = getCredentials(credentials);
    const base = `https://${shop}/admin/api/2024-10`;
    const res = await fetch(`${base}/inventory_levels/set.json`, {
      method: 'POST',
      headers: {
        'X-Shopify-Access-Token': accessToken,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ location_id: Number(input.locationId) || input.locationId, inventory_item_id: Number(input.inventoryItemId) || input.inventoryItemId, available: input.available }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw shopifyError('set inventory level', res, data);
    const level = data.inventory_level || {};
    return { inventoryItemId: level.inventory_item_id || input.inventoryItemId, available: level.available != null ? level.available : input.available };
  },
};
