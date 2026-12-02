// Google Analytics — Run pivot report. Self-contained: only requires googleapis +
// zod. Copyable verbatim into a generated agent project — no Nexora backend
// imports, no sibling tool files. Credentials are passed in by the caller
// (from the secrets store); this file never reads process.env and never
// hardcodes a key.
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
  name: 'Run pivot report',
  write: false,
  description: 'Runs a GA4 pivot report (rows broken down by a pivot dimension, e.g. sessions by date and country).',
  input: z.object({
    propertyId: z.string().min(1, 'A property ID is required'),
    startDate: z.string().optional().default('30daysAgo'),
    endDate: z.string().optional().default('today'),
    dimensions: z.array(z.string()).optional().default(['date']),
    metrics: z.array(z.string()).optional().default(['sessions']),
    pivotDimension: z.string().min(1, 'A pivot dimension is required (e.g. "country")'),
    pivotLimit: z.number().int().min(1).max(250).optional().default(10),
    limit: z.number().int().min(1).max(1000).optional().default(100),
  }),
  run: async (credentials, input) => {
    const analyticsdata = google.analyticsdata({ version: 'v1beta', auth: getAuth(credentials) });
    // Per the Data API pivot guide: every dimension must be listed in
    // `dimensions`, and a dimension is only visible if it also appears in a
    // Pivot's fieldNames. RunPivotReportRequest has no top-level `limit` —
    // the row limit lives on the row Pivot, the column limit on the pivot
    // Pivot. So build two pivots (rows = `dimensions`, columns =
    // `pivotDimension`) and register the pivot dimension in `dimensions`.
    const rowDimensions = input.dimensions.filter((name) => name !== input.pivotDimension);
    const allDimensions = [...rowDimensions, input.pivotDimension];
    const pivots = [];
    if (rowDimensions.length > 0) {
      pivots.push({ fieldNames: rowDimensions, limit: input.limit });
    }
    pivots.push({ fieldNames: [input.pivotDimension], limit: input.pivotLimit });
    const { data } = await analyticsdata.properties.runPivotReport({
      property: `properties/${input.propertyId}`,
      requestBody: {
        dateRanges: [{ startDate: input.startDate, endDate: input.endDate }],
        dimensions: allDimensions.map((name) => ({ name })),
        metrics: input.metrics.map((name) => ({ name })),
        pivots,
      },
    });
    const rows = mapRows(data);
    return { rows, rowCount: data.rowCount || rows.length };
  },
};
