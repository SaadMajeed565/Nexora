// Google Sheets — Write range. Self-contained: only requires googleapis +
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

const cellValue = z.union([z.string(), z.number(), z.boolean()]);

module.exports = {
  toolkit: 'google-sheets',
  name: 'Write range',
  write: true,
  description: 'Writes a 2D block of values to a range (overwrites existing cells).',
  input: z.object({
    spreadsheetId: z.string().min(1, 'A spreadsheet id is required'),
    range: z.string().min(1, 'A range is required (e.g. "Sheet1!A1:B2")'),
    values: z.array(z.array(cellValue).min(1)).min(1, 'At least one row of values is required'),
    valueInputOption: z.enum(['RAW', 'USER_ENTERED']).optional().default('RAW'),
  }),
  run: async (credentials, input) => {
    const sheets = google.sheets({ version: 'v4', auth: getAuth(credentials) });
    const { data } = await sheets.spreadsheets.values.update({
      spreadsheetId: input.spreadsheetId,
      range: input.range,
      valueInputOption: input.valueInputOption,
      requestBody: { values: input.values },
    });
    return {
      updatedRange: data.updatedRange,
      updatedRows: data.updatedRows || 0,
      updatedColumns: data.updatedColumns || 0,
      updatedCells: data.updatedCells || 0,
    };
  },
};
