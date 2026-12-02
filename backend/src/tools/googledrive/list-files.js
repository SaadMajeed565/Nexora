// Google Drive — List files. Self-contained: only requires googleapis +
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
      'googledrive: Google OAuth credentials are required (clientId, clientSecret, and refreshToken or accessToken)'
    );
  }
  const oauth2 = new google.auth.OAuth2(clientId, clientSecret);
  oauth2.setCredentials({ access_token: accessToken, refresh_token: refreshToken });
  return oauth2;
}

module.exports = {
  toolkit: 'googledrive',
  name: 'List files',
  write: false,
  description: 'Lists files, optionally inside one folder or of one type.',
  input: z.object({
    folderId: z.string().optional(),
    mimeType: z.string().optional(),
    maxResults: z.number().int().min(1).max(100).optional().default(20),
    pageToken: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const drive = google.drive({ version: 'v3', auth: getAuth(credentials) });
    const clauses = ['trashed = false'];
    if (input.folderId) clauses.push(`'${input.folderId.replace(/'/g, "\\'")}' in parents`);
    if (input.mimeType) clauses.push(`mimeType = '${input.mimeType.replace(/'/g, "\\'")}'`);
    const { data } = await drive.files.list({
      q: clauses.join(' and '),
      pageSize: input.maxResults,
      pageToken: input.pageToken,
      fields: 'nextPageToken, files(id, name, mimeType, modifiedTime, size)',
      orderBy: 'modifiedTime desc',
    });
    return {
      files: (data.files || []).map((f) => ({
        id: f.id,
        name: f.name,
        mimeType: f.mimeType,
        modifiedTime: f.modifiedTime,
        size: f.size || null,
      })),
      nextPageToken: data.nextPageToken || null,
    };
  },
};
