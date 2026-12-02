// YouTube — Update video. Self-contained: only requires googleapis +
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
  name: 'Update video',
  write: true,
  description: 'Updates a video\'s title, description, tags, category or privacy status.',
  input: z.object({
    videoId: z.string().min(1, 'A video id is required'),
    title: z.string().min(1, 'A title is required'),
    description: z.string().optional(),
    tags: z.array(z.string()).optional(),
    categoryId: z.string().optional().default('22'),
    privacyStatus: z.enum(['public', 'unlisted', 'private']).optional(),
  }),
  run: async (credentials, input) => {
    const youtube = google.youtube({ version: 'v3', auth: getAuth(credentials) });
    const requestBody = {
      id: input.videoId,
      snippet: {
        title: input.title,
        categoryId: input.categoryId,
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.tags !== undefined ? { tags: input.tags } : {}),
      },
    };
    const part = ['snippet'];
    if (input.privacyStatus !== undefined) {
      requestBody.status = { privacyStatus: input.privacyStatus };
      part.push('status');
    }
    let data;
    try {
      ({ data } = await youtube.videos.update({ part, requestBody }));
    } catch (err) {
      throw new Error(`youtube: update video failed: ${err.message}`);
    }
    return {
      id: data.id,
      title: data.snippet && data.snippet.title,
      privacyStatus: data.status && data.status.privacyStatus,
    };
  },
};
