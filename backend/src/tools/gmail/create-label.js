// Gmail — Create label. Self-contained: only requires googleapis +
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
  name: 'Create label',
  write: true,
  description: 'Creates a new user label.',
  input: z.object({
    name: z.string().min(1, 'A label name is required'),
    labelListVisibility: z.enum(['labelShow', 'labelShowIfUnread', 'labelHide']).optional().default('labelShow'),
    messageListVisibility: z.enum(['show', 'hide']).optional().default('show'),
  }),
  run: async (credentials, input) => {
    const gmail = google.gmail({ version: 'v1', auth: getAuth(credentials) });
    const { data } = await gmail.users.labels.create({
      userId: 'me',
      requestBody: {
        name: input.name,
        labelListVisibility: input.labelListVisibility,
        messageListVisibility: input.messageListVisibility,
      },
    });
    return { id: data.id, name: data.name, type: data.type || null };
  },
};
