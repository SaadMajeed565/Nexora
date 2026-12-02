// Google Drive — Share file. Self-contained: only requires googleapis +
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
  name: 'Share file',
  write: true,
  description: 'Shares a file with a person, a group, a domain, or anyone with the link.',
  input: z.object({
    fileId: z.string().min(1, 'A file id is required'),
    type: z.enum(['user', 'group', 'domain', 'anyone']),
    role: z.enum(['reader', 'commenter', 'writer', 'organizer', 'owner']).optional().default('reader'),
    emailAddress: z.string().email().optional(),
    domain: z.string().optional(),
    sendNotificationEmail: z.boolean().optional().default(false),
  }).superRefine((v, ctx) => {
    // Drive API: the grantee identifier is required based on type —
    // emailAddress for user/group, domain for domain.
    if ((v.type === 'user' || v.type === 'group') && !v.emailAddress) {
      ctx.addIssue({ code: 'custom', path: ['emailAddress'], message: 'An email address is required when type is user or group' });
    }
    if (v.type === 'domain' && !v.domain) {
      ctx.addIssue({ code: 'custom', path: ['domain'], message: 'A domain is required when type is domain' });
    }
  }),
  run: async (credentials, input) => {
    const drive = google.drive({ version: 'v3', auth: getAuth(credentials) });
    const { data } = await drive.permissions.create({
      fileId: input.fileId,
      sendNotificationEmail: input.sendNotificationEmail,
      requestBody: {
        type: input.type,
        role: input.role,
        emailAddress: input.emailAddress,
        domain: input.domain,
      },
      fields: 'id, type, role, emailAddress',
    });
    return { id: data.id, type: data.type, role: data.role, emailAddress: data.emailAddress || null };
  },
};
