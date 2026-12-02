// Google Maps — Search places. Self-contained: only uses Node's built-in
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

module.exports = {
  toolkit: 'google-maps',
  name: 'Search places',
  write: false,
  description: 'Searches for places matching a text query using the Google Places API.',
  input: z.object({
    query: z.string().min(1, 'A search query is required'),
    location: z.string().optional(),
    radius: z.number().int().min(1).optional(),
  }),
  run: async (credentials, input) => {
    const { apiKey } = getCredentials(credentials);
    const params = new URLSearchParams({ query: input.query, key: apiKey });
    if (input.location) params.set('location', input.location);
    if (input.radius !== undefined) params.set('radius', String(input.radius));
    const res = await fetch(
      `https://maps.googleapis.com/maps/api/place/textsearch/json?${params.toString()}`
    );
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(
        `google-maps: search places failed (${res.status}): ${(data && data.error_message) || 'unknown error'}`
      );
    }
    if (data && data.status && data.status !== 'OK' && data.status !== 'ZERO_RESULTS') {
      throw new Error(
        `google-maps: search places failed (${data.status}): ${data.error_message || 'unknown error'}`
      );
    }
    const places = ((data && data.results) || []).map((p) => ({
      name: p.name,
      address: p.formatted_address || null,
      rating: p.rating || null,
      placeId: p.place_id,
    }));
    return { places, count: places.length };
  },
};
