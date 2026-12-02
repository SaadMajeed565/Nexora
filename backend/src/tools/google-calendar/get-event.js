// Google Calendar — Get event. Self-contained: only requires googleapis +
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
  name: 'Get event',
  write: false,
  description: 'Returns one calendar event with its attendees and location.',
  input: z.object({
    eventId: z.string().min(1, 'An event id is required'),
    calendarId: z.string().optional().default('primary'),
  }),
  run: async (credentials, input) => {
    const calendar = google.calendar({ version: 'v3', auth: getAuth(credentials) });
    const { data } = await calendar.events.get({ calendarId: input.calendarId, eventId: input.eventId });
    return {
      id: data.id,
      summary: data.summary || null,
      description: data.description || null,
      location: data.location || null,
      status: data.status || null,
      start: data.start && (data.start.dateTime || data.start.date),
      end: data.end && (data.end.dateTime || data.end.date),
      attendees: (data.attendees || []).map((a) => ({ email: a.email, responseStatus: a.responseStatus || null })),
      htmlLink: data.htmlLink || null,
    };
  },
};
