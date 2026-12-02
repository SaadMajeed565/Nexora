// YouTube — Post comment. Self-contained: only requires googleapis +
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
  name: 'Post comment',
  write: true,
  description: 'Posts a top-level comment on a YouTube video.',
  input: z.object({
    videoId: z.string().min(1, 'A video id is required'),
    text: z.string().min(1, 'Comment text is required'),
  }),
  run: async (credentials, input) => {
    const youtube = google.youtube({ version: 'v3', auth: getAuth(credentials) });
    let data;
    try {
      ({ data } = await youtube.commentThreads.insert({
        part: ['snippet'],
        requestBody: {
          snippet: {
            videoId: input.videoId,
            topLevelComment: { snippet: { textOriginal: input.text } },
          },
        },
      }));
    } catch (err) {
      throw new Error(`youtube: post comment failed: ${err.message}`);
    }
    const top = data.snippet && data.snippet.topLevelComment;
    return {
      id: data.id,
      text: (top && top.snippet && top.snippet.textDisplay) || input.text,
    };
  },
};
