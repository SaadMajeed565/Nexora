// YouTube — Reply to comment. Self-contained: only requires googleapis +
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
      'youtube: Google OAuth credentials are required (clientId, clientSecret, and refreshToken or accessToken)'
    );
  }
  const oauth2 = new google.auth.OAuth2(clientId, clientSecret);
  oauth2.setCredentials({ access_token: accessToken, refresh_token: refreshToken });
  return oauth2;
}

module.exports = {
  toolkit: 'youtube',
  name: 'Reply to comment',
  write: true,
  description: 'Posts a reply to an existing YouTube comment.',
  input: z.object({
    parentId: z.string().min(1, 'A parent comment id is required'),
    text: z.string().min(1, 'Reply text is required'),
  }),
  run: async (credentials, input) => {
    const youtube = google.youtube({ version: 'v3', auth: getAuth(credentials) });
    let data;
    try {
      ({ data } = await youtube.comments.insert({
        part: ['snippet'],
        requestBody: {
          snippet: { parentId: input.parentId, textOriginal: input.text },
        },
      }));
    } catch (err) {
      throw new Error(`youtube: reply to comment failed: ${err.message}`);
    }
    return {
      id: data.id,
      text: (data.snippet && data.snippet.textDisplay) || input.text,
    };
  },
};
