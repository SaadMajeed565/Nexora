// Google Maps — Geocode address. Self-contained: only uses Node's built-in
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

module.exports = {
  toolkit: 'google-maps',
  name: 'Geocode address',
  write: false,
  description: 'Converts a street address into coordinates and a formatted address.',
  input: z.object({
    address: z.string().min(1, 'An address is required'),
  }),
  run: async (credentials, input) => {
    const { apiKey } = getCredentials(credentials);
    const res = await fetch(
      `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(input.address)}&key=${apiKey}`
    );
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(
        `google-maps: geocode address failed (${res.status}): ${(data && data.error_message) || 'unknown error'}`
      );
    }
    if (data && data.status && data.status !== 'OK' && data.status !== 'ZERO_RESULTS') {
      throw new Error(
        `google-maps: geocode address failed (${data.status}): ${data.error_message || 'unknown error'}`
      );
    }
    const first = ((data && data.results) || [])[0];
    if (!first) {
      return { formattedAddress: null, lat: null, lng: null, placeId: null };
    }
    const location = (first.geometry && first.geometry.location) || {};
    return {
      formattedAddress: first.formatted_address || null,
      lat: location.lat !== undefined ? location.lat : null,
      lng: location.lng !== undefined ? location.lng : null,
      placeId: first.place_id || null,
    };
  },
};
