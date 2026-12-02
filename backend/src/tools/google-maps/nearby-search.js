// Google Maps — Nearby search. Self-contained: only uses Node's built-in
// global fetch + zod — no extra SDK. Copyable verbatim into a generated
// agent project — no Nexora backend imports, no sibling tool files.
// Credentials are passed in by the caller (from the secrets store); this
// file never reads process.env and never hardcodes a key.
//
// Expected credentials: { apiKey } (a Google Maps Platform API key with the
// Places API enabled).
const { z } = require('zod');

function getCredentials(credentials) {
  const { apiKey } = credentials || {};
  if (!apiKey) {
    throw new Error('google-maps: credentials are required (apiKey)');
  }
  return { apiKey };
}

async function mapsGet(url, label) {
  const res = await fetch(url);
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(
      `google-maps: ${label} failed (${res.status}): ${(data && data.error_message) || 'unknown error'}`
    );
  }
  if (data && data.status && data.status !== 'OK' && data.status !== 'ZERO_RESULTS') {
    throw new Error(
      `google-maps: ${label} failed (${data.status}): ${data.error_message || 'unknown error'}`
    );
  }
  return data || {};
}

module.exports = {
  toolkit: 'google-maps',
  name: 'Nearby search',
  write: false,
  description: 'Finds places near a location (coordinates), optionally filtered by type or keyword.',
  input: z.object({
    location: z.string().min(1, 'A location is required as "lat,lng" (e.g. "24.86,67.00")'),
    radius: z.number().int().min(1).max(50000).optional().default(1500),
    type: z.string().optional(),
    keyword: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const { apiKey } = getCredentials(credentials);
    const params = new URLSearchParams({
      location: input.location,
      radius: String(input.radius),
      key: apiKey,
    });
    if (input.type) params.set('type', input.type);
    if (input.keyword) params.set('keyword', input.keyword);
    const data = await mapsGet(
      `https://maps.googleapis.com/maps/api/place/nearbysearch/json?${params.toString()}`,
      'nearby search'
    );
    const places = (data.results || []).map((p) => ({
      name: p.name,
      address: p.vicinity || null,
      rating: p.rating || null,
      placeId: p.place_id,
      location: p.geometry && p.geometry.location ? p.geometry.location : null,
    }));
    return { places, count: places.length };
  },
};
