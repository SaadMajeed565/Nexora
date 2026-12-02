// Google Calendar — Check free busy. Self-contained: only requires googleapis +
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

const isoDateTime = z
  .string()
  .min(1, 'An ISO date-time is required')
  .refine((s) => !Number.isNaN(Date.parse(s)), 'Must be a valid ISO date-time');

module.exports = {
  toolkit: 'google-calendar',
  name: 'Check free busy',
  write: false,
  description: 'Returns the busy periods for one or more calendars in a time range.',
  input: z.object({
    timeMin: isoDateTime,
    timeMax: isoDateTime,
    calendarIds: z.array(z.string().min(1)).min(1, 'At least one calendar id is required'),
  }),
  run: async (credentials, input) => {
    const calendar = google.calendar({ version: 'v3', auth: getAuth(credentials) });
    const { data } = await calendar.freebusy.query({
      requestBody: {
        timeMin: input.timeMin,
        timeMax: input.timeMax,
        items: input.calendarIds.map((id) => ({ id })),
      },
    });
    const calendars = {};
    for (const [id, entry] of Object.entries(data.calendars || {})) {
      calendars[id] = (entry.busy || []).map((b) => ({ start: b.start, end: b.end }));
    }
    return { calendars };
  },
};
