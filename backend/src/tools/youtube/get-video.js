// YouTube — Get video. Self-contained: only requires googleapis +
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
  name: 'Get video',
  write: false,
  description: 'Returns full metadata for a YouTube video: title, description, duration and privacy status.',
  input: z.object({
    videoId: z.string().min(1, 'A video id is required'),
  }),
  run: async (credentials, input) => {
    const youtube = google.youtube({ version: 'v3', auth: getAuth(credentials) });
    let data;
    try {
      ({ data } = await youtube.videos.list({
        part: ['snippet', 'contentDetails', 'status'],
        id: [input.videoId],
      }));
    } catch (err) {
      throw new Error(`youtube: get video failed: ${err.message}`);
    }
    const item = (data.items || [])[0];
    if (!item) {
      throw new Error(`youtube: get video failed: video not found (${input.videoId})`);
    }
    const snippet = item.snippet || {};
    return {
      id: item.id,
      title: snippet.title || null,
      description: snippet.description || null,
      channelId: snippet.channelId || null,
      channelTitle: snippet.channelTitle || null,
      publishedAt: snippet.publishedAt || null,
      tags: snippet.tags || [],
      categoryId: snippet.categoryId || null,
      duration: (item.contentDetails && item.contentDetails.duration) || null,
      privacyStatus: (item.status && item.status.privacyStatus) || null,
    };
  },
};
