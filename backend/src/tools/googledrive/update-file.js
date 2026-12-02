// Google Drive — Update file. Self-contained: only requires googleapis +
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
  name: 'Update file',
  write: true,
  description: 'Renames a file or moves it by changing its parent folders.',
  input: z.object({
    fileId: z.string().min(1, 'A file id is required'),
    name: z.string().min(1).optional(),
    addParents: z.string().optional(),
    removeParents: z.string().optional(),
  }).refine((v) => v.name !== undefined || v.addParents !== undefined || v.removeParents !== undefined, {
    message: 'At least one of name, addParents or removeParents is required',
  }),
  run: async (credentials, input) => {
    const drive = google.drive({ version: 'v3', auth: getAuth(credentials) });
    const { data } = await drive.files.update({
      fileId: input.fileId,
      addParents: input.addParents,
      removeParents: input.removeParents,
      requestBody: input.name !== undefined ? { name: input.name } : {},
      fields: 'id, name, mimeType, parents',
    });
    return { id: data.id, name: data.name, mimeType: data.mimeType, parents: data.parents || [] };
  },
};
