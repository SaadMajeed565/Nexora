// YouTube — Upload video. Self-contained: only requires googleapis +
// zod + Node's built-in stream module. Copyable verbatim into a generated
// agent project — no Nexora backend imports, no sibling tool files.
// Credentials are passed in by the caller (from the secrets store); this
// file never reads process.env and never hardcodes a key.
//
// Expected credentials: { clientId, clientSecret, refreshToken, accessToken? }
// (Google OAuth2 — refreshToken is preferred; accessToken alone also works
// until it expires.)
const { Readable } = require('stream');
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
  name: 'Upload video',
  write: true,
  description: 'Uploads a video (base64 content) to the authenticated user\'s YouTube channel.',
  input: z.object({
    title: z.string().min(1, 'A title is required'),
    description: z.string().optional(),
    tags: z.array(z.string()).optional(),
    privacyStatus: z.enum(['public', 'unlisted', 'private']).optional().default('private'),
    contentBase64: z.string().min(1, 'Video content (base64) is required'),
    mimeType: z.string().optional().default('video/mp4'),
  }),
  run: async (credentials, input) => {
    const youtube = google.youtube({ version: 'v3', auth: getAuth(credentials) });
    let data;
    try {
      ({ data } = await youtube.videos.insert({
        part: ['snippet', 'status'],
        requestBody: {
          snippet: {
            title: input.title,
            ...(input.description ? { description: input.description } : {}),
            ...(input.tags ? { tags: input.tags } : {}),
          },
          status: { privacyStatus: input.privacyStatus },
        },
        media: {
          mimeType: input.mimeType,
          body: Readable.from(Buffer.from(input.contentBase64, 'base64')),
        },
      }));
    } catch (err) {
      throw new Error(`youtube: upload video failed: ${err.message}`);
    }
    return {
      id: data.id,
      title: data.snippet && data.snippet.title,
      privacyStatus: data.status && data.status.privacyStatus,
    };
  },
};
