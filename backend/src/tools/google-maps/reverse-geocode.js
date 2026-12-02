// Google Maps — Reverse geocode. Self-contained: only uses Node's built-in
// global fetch + zod — no extra SDK. Copyable verbatim into a generated
// agent project — no Nexora backend imports, no sibling tool files.
// Credentials are passed in by the caller (from the secrets store); this
// file never reads process.env and never hardcodes a key.
//
// Expected credentials: { apiKey } (a Google Maps Platform API key with the
// Geocoding API enabled).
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
  name: 'Reverse geocode',
  write: false,
  description: 'Converts coordinates into a formatted street address.',
  input: z.object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
  }),
  run: async (credentials, input) => {
    const { apiKey } = getCredentials(credentials);
    const data = await mapsGet(
      `https://maps.googleapis.com/maps/api/geocode/json?latlng=${input.lat},${input.lng}&key=${apiKey}`,
      'reverse geocode'
    );
    const first = (data.results || [])[0];
    if (!first) {
      return { formattedAddress: null, placeId: null, results: [] };
    }
    return {
      formattedAddress: first.formatted_address || null,
      placeId: first.place_id || null,
      results: (data.results || []).map((r) => ({
        formattedAddress: r.formatted_address || null,
        placeId: r.place_id || null,
        types: r.types || [],
      })),
    };
  },
};
