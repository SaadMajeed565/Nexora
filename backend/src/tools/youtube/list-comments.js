// YouTube — List comments. Self-contained: only requires googleapis +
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
  name: 'List comments',
  write: false,
  description: 'Lists top-level comments on a YouTube video.',
  input: z.object({
    videoId: z.string().min(1, 'A video id is required'),
    maxResults: z.number().int().min(1).max(100).optional().default(20),
    order: z.enum(['time', 'relevance']).optional().default('time'),
  }),
  run: async (credentials, input) => {
    const youtube = google.youtube({ version: 'v3', auth: getAuth(credentials) });
    let data;
    try {
      ({ data } = await youtube.commentThreads.list({
        part: ['snippet'],
        videoId: input.videoId,
        maxResults: input.maxResults,
        order: input.order,
      }));
    } catch (err) {
      throw new Error(`youtube: list comments failed: ${err.message}`);
    }
    return {
      comments: (data.items || []).map((item) => {
        const top = (item.snippet && item.snippet.topLevelComment) || {};
        const s = top.snippet || {};
        return {
          id: item.id,
          author: s.authorDisplayName || null,
          text: s.textDisplay || null,
          likeCount: s.likeCount || 0,
          publishedAt: s.publishedAt || null,
          totalReplyCount: (item.snippet && item.snippet.totalReplyCount) || 0,
        };
      }),
    };
  },
};
