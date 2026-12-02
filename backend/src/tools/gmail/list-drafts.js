// Gmail — List drafts. Self-contained: only requires googleapis +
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
      'gmail: Google OAuth credentials are required (clientId, clientSecret, and refreshToken or accessToken)'
    );
  }
  const oauth2 = new google.auth.OAuth2(clientId, clientSecret);
  oauth2.setCredentials({ access_token: accessToken, refresh_token: refreshToken });
  return oauth2;
}

module.exports = {
  toolkit: 'gmail',
  name: 'List drafts',
  write: false,
  description: 'Lists the draft emails in the mailbox.',
  input: z.object({
    maxResults: z.number().int().min(1).max(100).optional().default(10),
    pageToken: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const gmail = google.gmail({ version: 'v1', auth: getAuth(credentials) });
    const { data } = await gmail.users.drafts.list({
      userId: 'me',
      maxResults: input.maxResults,
      pageToken: input.pageToken,
    });
    return {
      drafts: (data.drafts || []).map((d) => ({
        id: d.id,
        messageId: d.message && d.message.id,
        threadId: d.message && d.message.threadId,
      })),
      nextPageToken: data.nextPageToken || null,
    };
  },
};
