// Google Drive — Create folder. Self-contained: only requires googleapis +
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

const FOLDER_MIME = 'application/vnd.google-apps.folder';

module.exports = {
  toolkit: 'googledrive',
  name: 'Create folder',
  write: true,
  description: 'Creates a new folder, optionally inside a parent folder.',
  input: z.object({
    name: z.string().min(1, 'A folder name is required'),
    parentId: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const drive = google.drive({ version: 'v3', auth: getAuth(credentials) });
    const { data } = await drive.files.create({
      requestBody: {
        name: input.name,
        mimeType: FOLDER_MIME,
        parents: input.parentId ? [input.parentId] : undefined,
      },
      fields: 'id, name, mimeType, webViewLink',
    });
    return { id: data.id, name: data.name, mimeType: data.mimeType, webViewLink: data.webViewLink || null };
  },
};
