// Google Drive — Upload file. Self-contained: only requires googleapis +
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
      'googledrive: Google OAuth credentials are required (clientId, clientSecret, and refreshToken or accessToken)'
    );
  }
  const oauth2 = new google.auth.OAuth2(clientId, clientSecret);
  oauth2.setCredentials({ access_token: accessToken, refresh_token: refreshToken });
  return oauth2;
}
module.exports = {
  toolkit: 'googledrive',
  name: 'Upload file',
  write: true,
  description: 'Uploads a file (base64 content) to Drive, optionally into a folder.',
  input: z.object({
    name: z.string().min(1, 'A file name is required'),
    contentBase64: z.string().min(1, 'File content (base64) is required'),
    mimeType: z.string().optional().default('application/octet-stream'),
    folderId: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const drive = google.drive({ version: 'v3', auth: getAuth(credentials) });
    const { data } = await drive.files.create({
      requestBody: {
        name: input.name,
        mimeType: input.mimeType,
        parents: input.folderId ? [input.folderId] : undefined,
      },
      media: {
        mimeType: input.mimeType,
        body: Readable.from(Buffer.from(input.contentBase64, 'base64')),
      },
      fields: 'id, name, mimeType, webViewLink',
    });
    return { id: data.id, name: data.name, mimeType: data.mimeType, webViewLink: data.webViewLink || null };
  },
};
