// Google Analytics — Run realtime report. Self-contained: only requires
// googleapis + zod. Copyable verbatim into a generated agent project — no
// Nexora backend imports, no sibling tool files. Credentials are passed in
// by the caller (from the secrets store); this file never reads process.env
// and never hardcodes a key.
//
// Expected credentials: { clientId, clientSecret, refreshToken, accessToken? }
// (Google OAuth2 — refreshToken is preferred; accessToken alone also works
// until it expires.)
const { google } = require('googleapis');
const { z } = require('zod');

function getAuth(credentials) {
  const { clientId, clientSecret, refreshToken, accessToken } = credentials || {};
  if (!clientId || !clientSecret || (!refreshToken && !accessToken)) {
    throw new Error(
      'google-analytics: Google OAuth credentials are required (clientId, clientSecret, and refreshToken or accessToken)'
    );
  }
  const oauth2 = new google.auth.OAuth2(clientId, clientSecret);
  oauth2.setCredentials({ access_token: accessToken, refresh_token: refreshToken });
  return oauth2;
}

function mapRows(data) {
  const dimensionNames = (data.dimensionHeaders || []).map((h) => h.name);
  const metricNames = (data.metricHeaders || []).map((h) => h.name);
  return (data.rows || []).map((row) => {
    const out = {};
    dimensionNames.forEach((name, i) => {
      const value = (row.dimensionValues || [])[i];
      out[name] = value ? value.value : null;
    });
    metricNames.forEach((name, i) => {
      const value = (row.metricValues || [])[i];
      out[name] = value ? value.value : null;
    });
    return out;
  });
}

module.exports = {
  toolkit: 'google-analytics',
  name: 'Run realtime report',
  write: false,
  description: 'Runs a Google Analytics 4 realtime report (last 30 minutes) for a property.',
  input: z.object({
    propertyId: z.string().min(1, 'A property ID is required'),
    dimensions: z.array(z.string()).optional().default(['country']),
    metrics: z.array(z.string()).optional().default(['activeUsers']),
    limit: z.number().int().min(1).max(1000).optional().default(20),
  }),
  run: async (credentials, input) => {
    const analyticsdata = google.analyticsdata({ version: 'v1beta', auth: getAuth(credentials) });
    const { data } = await analyticsdata.properties.runRealtimeReport({
      property: `properties/${input.propertyId}`,
      requestBody: {
        dimensions: input.dimensions.map((name) => ({ name })),
        metrics: input.metrics.map((name) => ({ name })),
        limit: input.limit,
      },
    });
    const rows = mapRows(data);
    return { rows, rowCount: data.rowCount || rows.length };
  },
};
