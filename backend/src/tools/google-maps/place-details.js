// Google Maps — Place details. Self-contained: only uses Node's built-in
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
  name: 'Place details',
  write: false,
  description: 'Gets details for one place — address, phone, rating, hours and website.',
  input: z.object({
    placeId: z.string().min(1, 'A place ID is required'),
  }),
  run: async (credentials, input) => {
    const { apiKey } = getCredentials(credentials);
    const fields = 'name,formatted_address,formatted_phone_number,rating,opening_hours,website';
    const res = await fetch(
      `https://maps.googleapis.com/maps/api/place/details/json?place_id=${encodeURIComponent(input.placeId)}&fields=${fields}&key=${apiKey}`
    );
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(
        `google-maps: place details failed (${res.status}): ${(data && data.error_message) || 'unknown error'}`
      );
    }
    if (data && data.status && data.status !== 'OK') {
      throw new Error(
        `google-maps: place details failed (${data.status}): ${data.error_message || 'unknown error'}`
      );
    }
    const result = (data && data.result) || {};
    return {
      placeId: input.placeId,
      name: result.name || null,
      address: result.formatted_address || null,
      phone: result.formatted_phone_number || null,
      rating: result.rating || null,
      website: result.website || null,
      openingHours: result.opening_hours ? result.opening_hours.weekday_text || null : null,
    };
  },
};
