// Google Sheets — Add sheet. Self-contained: only requires googleapis +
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
  name: 'Add sheet',
  write: true,
  description: 'Adds a new sheet (tab) to an existing spreadsheet.',
  input: z.object({
    spreadsheetId: z.string().min(1, 'A spreadsheet id is required'),
    title: z.string().min(1, 'A sheet title is required'),
  }),
  run: async (credentials, input) => {
    const sheets = google.sheets({ version: 'v4', auth: getAuth(credentials) });
    const { data } = await sheets.spreadsheets.batchUpdate({
      spreadsheetId: input.spreadsheetId,
      requestBody: { requests: [{ addSheet: { properties: { title: input.title } } }] },
    });
    const reply = (data.replies || [])[0] || {};
    const props = (reply.addSheet && reply.addSheet.properties) || {};
    return { spreadsheetId: data.spreadsheetId, sheetId: props.sheetId, title: props.title || input.title };
  },
};
