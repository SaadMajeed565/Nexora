// Google Maps — Get directions. Self-contained: only uses Node's built-in
// global fetch + zod — no extra SDK. Copyable verbatim into a generated
// agent project — no Nexora backend imports, no sibling tool files.
// Credentials are passed in by the caller (from the secrets store); this
// file never reads process.env and never hardcodes a key.
//
// Expected credentials: { apiKey } (a Google Maps Platform API key with the
// Directions API enabled).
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
  name: 'Get directions',
  write: false,
  description: 'Gets driving, walking, transit or bicycling directions between two places.',
  input: z.object({
    origin: z.string().min(1, 'An origin is required'),
    destination: z.string().min(1, 'A destination is required'),
    mode: z.enum(['driving', 'walking', 'bicycling', 'transit']).optional().default('driving'),
  }),
  run: async (credentials, input) => {
    const { apiKey } = getCredentials(credentials);
    const params = new URLSearchParams({
      origin: input.origin,
      destination: input.destination,
      mode: input.mode,
      key: apiKey,
    });
    const data = await mapsGet(
      `https://maps.googleapis.com/maps/api/directions/json?${params.toString()}`,
      'get directions'
    );
    const route = (data.routes || [])[0];
    if (!route) return { summary: null, distanceMeters: null, durationSeconds: null, steps: [] };
    const leg = (route.legs || [])[0] || {};
    return {
      summary: route.summary || null,
      distanceMeters: leg.distance ? leg.distance.value : null,
      distanceText: leg.distance ? leg.distance.text : null,
      durationSeconds: leg.duration ? leg.duration.value : null,
      durationText: leg.duration ? leg.duration.text : null,
      startAddress: leg.start_address || null,
      endAddress: leg.end_address || null,
      steps: (leg.steps || []).map((s) => ({
        instruction: String(s.html_instructions || '').replace(/<[^>]*>/g, ''),
        distanceText: s.distance ? s.distance.text : null,
        durationText: s.duration ? s.duration.text : null,
      })),
    };
  },
};
