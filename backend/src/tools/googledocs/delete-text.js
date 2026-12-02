// Google Docs — Delete text. Self-contained: only requires googleapis +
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
      'googledocs: Google OAuth credentials are required (clientId, clientSecret, and refreshToken or accessToken)'
    );
  }
  const oauth2 = new google.auth.OAuth2(clientId, clientSecret);
  oauth2.setCredentials({ access_token: accessToken, refresh_token: refreshToken });
  return oauth2;
}

module.exports = {
  toolkit: 'googledocs',
  name: 'Delete text',
  write: true,
  description: 'Deletes the characters in a range of a Google Doc (start index inclusive, end index exclusive).',
  input: z.object({
    documentId: z.string().min(1, 'A document id is required'),
    startIndex: z.number().int().min(1, 'Start index must be at least 1'),
    endIndex: z.number().int().min(2, 'End index must be greater than the start index'),
  }).refine((v) => v.endIndex > v.startIndex, { message: 'End index must be greater than start index' }),
  outputSchema: z.object({
    id: z.string(),
    deletedChars: z.number(),
  }),
  run: async (credentials, input) => {
    const docs = google.docs({ version: 'v1', auth: getAuth(credentials) });
    await docs.documents.batchUpdate({
      documentId: input.documentId,
      requestBody: {
        requests: [
          { deleteContentRange: { range: { startIndex: input.startIndex, endIndex: input.endIndex } } },
        ],
      },
    });
    return { id: input.documentId, deletedChars: input.endIndex - input.startIndex };
  },
};
