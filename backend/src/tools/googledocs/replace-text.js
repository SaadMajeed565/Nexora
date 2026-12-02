// Google Docs — Replace text. Self-contained: only requires googleapis +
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
  name: 'Replace text',
  write: true,
  description: 'Replaces every occurrence of a text string in a Google Doc.',
  input: z.object({
    documentId: z.string().min(1, 'A document id is required'),
    findText: z.string().min(1, 'Text to find is required'),
    replaceText: z.string(),
    matchCase: z.boolean().optional().default(false),
  }),
  outputSchema: z.object({
    id: z.string(),
    occurrencesChanged: z.number(),
  }),
  run: async (credentials, input) => {
    const docs = google.docs({ version: 'v1', auth: getAuth(credentials) });
    const { data } = await docs.documents.batchUpdate({
      documentId: input.documentId,
      requestBody: {
        requests: [
          {
            replaceAllText: {
              containsText: { text: input.findText, matchCase: input.matchCase },
              replaceText: input.replaceText,
            },
          },
        ],
      },
    });
    const reply = (data.replies || [])[0] || {};
    const occurrences = (reply.replaceAllText && reply.replaceAllText.occurrencesChanged) || 0;
    return { id: input.documentId, occurrencesChanged: occurrences };
  },
};
