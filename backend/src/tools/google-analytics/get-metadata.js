// Google Analytics — Get metadata. Self-contained: only requires googleapis +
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

module.exports = {
  toolkit: 'google-analytics',
  name: 'Get metadata',
  write: false,
  description: 'Lists the dimensions and metrics available for a GA4 property.',
  input: z.object({
    propertyId: z.string().min(1, 'A property ID is required'),
  }),
  run: async (credentials, input) => {
    const analyticsdata = google.analyticsdata({ version: 'v1beta', auth: getAuth(credentials) });
    const { data } = await analyticsdata.properties.getMetadata({
      name: `properties/${input.propertyId}/metadata`,
    });
    return {
      dimensions: (data.dimensions || []).map((d) => ({ apiName: d.apiName, uiName: d.uiName || null, category: d.category || null })),
      metrics: (data.metrics || []).map((m) => ({ apiName: m.apiName, uiName: m.uiName || null, category: m.category || null, type: m.type || null })),
    };
  },
};
