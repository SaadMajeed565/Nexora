// Gmail — Modify message. Self-contained: only requires googleapis +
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
      'gmail: Google OAuth credentials are required (clientId, clientSecret, and refreshToken or accessToken)'
    );
  }
  const oauth2 = new google.auth.OAuth2(clientId, clientSecret);
  oauth2.setCredentials({ access_token: accessToken, refresh_token: refreshToken });
  return oauth2;
}

module.exports = {
  toolkit: 'gmail',
  name: 'Modify message',
  write: true,
  description:
    'Adds or removes labels on a message. Covers archiving (remove INBOX), marking read (remove UNREAD) or unread (add UNREAD), and applying or removing any label.',
  input: z.object({
    messageId: z.string().min(1, 'A message id is required'),
    addLabelIds: z.array(z.string()).optional().default([]),
    removeLabelIds: z.array(z.string()).optional().default([]),
  }).refine((v) => (v.addLabelIds && v.addLabelIds.length > 0) || (v.removeLabelIds && v.removeLabelIds.length > 0), {
    message: 'At least one label to add or remove is required',
  }),
  run: async (credentials, input) => {
    const gmail = google.gmail({ version: 'v1', auth: getAuth(credentials) });
    const { data } = await gmail.users.messages.modify({
      userId: 'me',
      id: input.messageId,
      requestBody: { addLabelIds: input.addLabelIds, removeLabelIds: input.removeLabelIds },
    });
    return { id: data.id, threadId: data.threadId, labelIds: data.labelIds || [] };
  },
};
