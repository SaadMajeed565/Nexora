// Google Calendar — Create calendar. Self-contained: only requires googleapis +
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
  name: 'Create calendar',
  write: true,
  description: 'Creates a new secondary calendar.',
  input: z.object({
    summary: z.string().min(1, 'A calendar name is required'),
    description: z.string().optional(),
    timeZone: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const calendar = google.calendar({ version: 'v3', auth: getAuth(credentials) });
    const { data } = await calendar.calendars.insert({
      requestBody: {
        summary: input.summary,
        description: input.description,
        timeZone: input.timeZone,
      },
    });
    return { id: data.id, summary: data.summary || null, timeZone: data.timeZone || null };
  },
};
