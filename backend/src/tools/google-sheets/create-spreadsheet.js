// Google Sheets — Create spreadsheet. Self-contained: only requires googleapis +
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
      'google-sheets: Google OAuth credentials are required (clientId, clientSecret, and refreshToken or accessToken)'
    );
  }
  const oauth2 = new google.auth.OAuth2(clientId, clientSecret);
  oauth2.setCredentials({ access_token: accessToken, refresh_token: refreshToken });
  return oauth2;
}

module.exports = {
  toolkit: 'google-sheets',
  name: 'Create spreadsheet',
  write: true,
  description: 'Creates a new spreadsheet, optionally with named sheets.',
  input: z.object({
    title: z.string().min(1, 'A spreadsheet title is required'),
    sheetTitles: z.array(z.string().min(1)).optional(),
  }),
  run: async (credentials, input) => {
    const sheets = google.sheets({ version: 'v4', auth: getAuth(credentials) });
    const requestBody = { properties: { title: input.title } };
    if (input.sheetTitles && input.sheetTitles.length > 0) {
      requestBody.sheets = input.sheetTitles.map((title) => ({ properties: { title } }));
    }
    const { data } = await sheets.spreadsheets.create({ requestBody });
    return {
      spreadsheetId: data.spreadsheetId,
      title: data.properties && data.properties.title,
      spreadsheetUrl: data.spreadsheetUrl || null,
      sheets: (data.sheets || []).map((s) => ({
        sheetId: s.properties && s.properties.sheetId,
        title: s.properties && s.properties.title,
      })),
    };
  },
};
