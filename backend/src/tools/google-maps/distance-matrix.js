// Google Maps — Distance matrix. Self-contained: only uses Node's built-in
// global fetch + zod — no extra SDK. Copyable verbatim into a generated
// agent project — no Nexora backend imports, no sibling tool files.
// Credentials are passed in by the caller (from the secrets store); this
// file never reads process.env and never hardcodes a key.
//
// Expected credentials: { apiKey } (a Google Maps Platform API key with the
// Distance Matrix API enabled).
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
  name: 'Distance matrix',
  write: false,
  description: 'Computes travel distance and duration between origins and destinations.',
  input: z.object({
    origins: z.array(z.string().min(1)).min(1, 'At least one origin is required'),
    destinations: z.array(z.string().min(1)).min(1, 'At least one destination is required'),
    mode: z.enum(['driving', 'walking', 'bicycling', 'transit']).optional().default('driving'),
  }),
  run: async (credentials, input) => {
    const { apiKey } = getCredentials(credentials);
    const params = new URLSearchParams({
      origins: input.origins.join('|'),
      destinations: input.destinations.join('|'),
      mode: input.mode,
      key: apiKey,
    });
    const data = await mapsGet(
      `https://maps.googleapis.com/maps/api/distancematrix/json?${params.toString()}`,
      'distance matrix'
    );
    const results = [];
    (data.rows || []).forEach((row, i) => {
      (row.elements || []).forEach((el, j) => {
        results.push({
          origin: input.origins[i],
          destination: input.destinations[j],
          status: el.status || null,
          distanceMeters: el.distance ? el.distance.value : null,
          distanceText: el.distance ? el.distance.text : null,
          durationSeconds: el.duration ? el.duration.value : null,
          durationText: el.duration ? el.duration.text : null,
        });
      });
    });
    return { results };
  },
};
