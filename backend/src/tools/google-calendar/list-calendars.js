// Google Calendar — List calendars. Self-contained: only requires googleapis +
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
      'google-calendar: Google OAuth credentials are required (clientId, clientSecret, and refreshToken or accessToken)'
    );
  }
  const oauth2 = new google.auth.OAuth2(clientId, clientSecret);
  oauth2.setCredentials({ access_token: accessToken, refresh_token: refreshToken });
  return oauth2;
}

module.exports = {
  toolkit: 'google-calendar',
  name: 'List calendars',
  write: false,
  description: 'Lists the calendars the user can access.',
  input: z.object({
    maxResults: z.number().int().min(1).max(250).optional().default(50),
    showHidden: z.boolean().optional().default(false),
  }),
  run: async (credentials, input) => {
    const calendar = google.calendar({ version: 'v3', auth: getAuth(credentials) });
    const { data } = await calendar.calendarList.list({
      maxResults: input.maxResults,
      showHidden: input.showHidden,
    });
    return {
      calendars: (data.items || []).map((c) => ({
        id: c.id,
        summary: c.summary || null,
        primary: !!c.primary,
        accessRole: c.accessRole || null,
        timeZone: c.timeZone || null,
      })),
    };
  },
};
