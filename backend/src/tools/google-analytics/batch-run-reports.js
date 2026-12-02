// Google Analytics — Batch run reports. Self-contained: only requires googleapis +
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

const reportSpec = z.object({
  dimensions: z.array(z.string()).min(1),
  metrics: z.array(z.string()).min(1),
  startDate: z.string().optional().default('30daysAgo'),
  endDate: z.string().optional().default('today'),
  limit: z.number().int().min(1).max(1000).optional().default(20),
});

module.exports = {
  toolkit: 'google-analytics',
  name: 'Batch run reports',
  write: false,
  description: 'Runs up to 5 GA4 reports for one property in a single call.',
  input: z.object({
    propertyId: z.string().min(1, 'A property ID is required'),
    reports: z.array(reportSpec).min(1, 'At least one report is required').max(5),
  }),
  run: async (credentials, input) => {
    const analyticsdata = google.analyticsdata({ version: 'v1beta', auth: getAuth(credentials) });
    const { data } = await analyticsdata.properties.batchRunReports({
      property: `properties/${input.propertyId}`,
      requestBody: {
        requests: input.reports.map((r) => ({
          dateRanges: [{ startDate: r.startDate, endDate: r.endDate }],
          dimensions: r.dimensions.map((name) => ({ name })),
          metrics: r.metrics.map((name) => ({ name })),
          limit: r.limit,
        })),
      },
    });
    return {
      reports: (data.reports || []).map((report) => {
        const rows = mapRows(report);
        return { rows, rowCount: report.rowCount || rows.length };
      }),
    };
  },
};
