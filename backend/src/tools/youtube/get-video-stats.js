// YouTube — Get video stats. Self-contained: only requires googleapis +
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
  name: 'Get video stats',
  write: false,
  description: 'Returns view, like and comment counts for a YouTube video.',
  input: z.object({
    videoId: z.string().min(1, 'A video id is required'),
  }),
  run: async (credentials, input) => {
    const youtube = google.youtube({ version: 'v3', auth: getAuth(credentials) });
    let data;
    try {
      ({ data } = await youtube.videos.list({
        part: ['statistics', 'snippet'],
        id: [input.videoId],
      }));
    } catch (err) {
      throw new Error(`youtube: get video stats failed: ${err.message}`);
    }
    const item = (data.items || [])[0];
    if (!item) {
      throw new Error(`youtube: get video stats failed: video not found (${input.videoId})`);
    }
    const stats = item.statistics || {};
    return {
      id: item.id,
      title: item.snippet && item.snippet.title,
      views: Number(stats.viewCount || 0),
      likes: Number(stats.likeCount || 0),
      comments: Number(stats.commentCount || 0),
    };
  },
};
