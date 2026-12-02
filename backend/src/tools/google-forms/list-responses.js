// Google Forms — List responses. Self-contained: only requires googleapis +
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
      'google-forms: Google OAuth credentials are required (clientId, clientSecret, and refreshToken or accessToken)'
    );
  }
  const oauth2 = new google.auth.OAuth2(clientId, clientSecret);
  oauth2.setCredentials({ access_token: accessToken, refresh_token: refreshToken });
  return oauth2;
}

module.exports = {
  toolkit: 'google-forms',
  name: 'List responses',
  write: false,
  description: 'Lists responses submitted to a Google Form.',
  input: z.object({
    formId: z.string().min(1, 'A form id is required'),
    limit: z.number().int().min(1).max(500).optional().default(50),
  }),
  run: async (credentials, input) => {
    const forms = google.forms({ version: 'v1', auth: getAuth(credentials) });
    let data;
    try {
      ({ data } = await forms.forms.responses.list({ formId: input.formId, pageSize: input.limit }));
    } catch (err) {
      throw new Error(`google-forms: list responses failed: ${err.message}`);
    }
    return {
      responses: (data.responses || []).map((r) => ({
        responseId: r.responseId,
        createTime: r.createTime,
        lastSubmittedTime: r.lastSubmittedTime,
      })),
    };
  },
};
