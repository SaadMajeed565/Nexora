// Google Forms — Create form. Self-contained: only requires googleapis +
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
  name: 'Create form',
  write: true,
  description: 'Creates a new Google Form with the given title.',
  input: z.object({
    title: z.string().min(1, 'A form title is required'),
  }),
  run: async (credentials, input) => {
    const forms = google.forms({ version: 'v1', auth: getAuth(credentials) });
    let data;
    try {
      ({ data } = await forms.forms.create({
        requestBody: { info: { title: input.title } },
      }));
    } catch (err) {
      throw new Error(`google-forms: create form failed: ${err.message}`);
    }
    return {
      formId: data.formId,
      title: (data.info && data.info.title) || input.title,
      responderUri: data.responderUri || null,
    };
  },
};
