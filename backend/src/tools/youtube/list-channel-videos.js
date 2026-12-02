// YouTube — List channel videos. Self-contained: only requires googleapis +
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
  name: 'List channel videos',
  write: false,
  description: 'Lists videos on the authenticated user\'s YouTube channel.',
  input: z.object({
    limit: z.number().int().min(1).max(50).optional().default(20),
  }),
  run: async (credentials, input) => {
    const youtube = google.youtube({ version: 'v3', auth: getAuth(credentials) });
    let data;
    try {
      ({ data } = await youtube.search.list({
        part: ['snippet'],
        forMine: true,
        type: ['video'],
        maxResults: input.limit,
      }));
    } catch (err) {
      throw new Error(`youtube: list channel videos failed: ${err.message}`);
    }
    return {
      videos: (data.items || []).map((item) => ({
        videoId: item.id && item.id.videoId,
        title: item.snippet && item.snippet.title,
        publishedAt: item.snippet && item.snippet.publishedAt,
      })),
    };
  },
};
