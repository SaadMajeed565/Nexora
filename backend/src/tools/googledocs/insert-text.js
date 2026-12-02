// Google Docs — Insert text. Self-contained: only requires googleapis +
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
  name: 'Insert text',
  write: true,
  description: 'Inserts text at a character index in a Google Doc (index 1 is the start).',
  input: z.object({
    documentId: z.string().min(1, 'A document id is required'),
    index: z.number().int().min(1, 'Index must be at least 1'),
    text: z.string().min(1, 'Text to insert is required'),
  }),
  outputSchema: z.object({
    id: z.string(),
    insertedChars: z.number(),
    index: z.number(),
  }),
  run: async (credentials, input) => {
    const docs = google.docs({ version: 'v1', auth: getAuth(credentials) });
    await docs.documents.batchUpdate({
      documentId: input.documentId,
      requestBody: {
        requests: [{ insertText: { location: { index: input.index }, text: input.text } }],
      },
    });
    return { id: input.documentId, insertedChars: input.text.length, index: input.index };
  },
};
