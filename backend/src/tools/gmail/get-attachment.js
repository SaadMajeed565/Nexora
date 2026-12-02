// Gmail — Get attachment. Self-contained: only requires googleapis +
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
  name: 'Get attachment',
  write: false,
  description: 'Downloads one message attachment as base64 content.',
  input: z.object({
    messageId: z.string().min(1, 'A message id is required'),
    attachmentId: z.string().min(1, 'An attachment id is required'),
  }),
  run: async (credentials, input) => {
    const gmail = google.gmail({ version: 'v1', auth: getAuth(credentials) });
    const { data } = await gmail.users.messages.attachments.get({
      userId: 'me',
      messageId: input.messageId,
      id: input.attachmentId,
    });
    // The API returns base64url data; normalise to standard base64.
    const contentBase64 = data.data
      ? Buffer.from(String(data.data).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('base64')
      : '';
    return { attachmentId: input.attachmentId, size: data.size || 0, contentBase64 };
  },
};
