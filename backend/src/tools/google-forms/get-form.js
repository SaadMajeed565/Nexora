// Google Forms — Get form. Self-contained: only requires googleapis +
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
  name: 'Get form',
  write: false,
  description: 'Returns a Google Form\'s title and question count.',
  input: z.object({
    formId: z.string().min(1, 'A form id is required'),
  }),
  run: async (credentials, input) => {
    const forms = google.forms({ version: 'v1', auth: getAuth(credentials) });
    let data;
    try {
      ({ data } = await forms.forms.get({ formId: input.formId }));
    } catch (err) {
      throw new Error(`google-forms: get form failed: ${err.message}`);
    }
    const info = data.info || {};
    return {
      formId: data.formId,
      title: info.title || info.documentTitle || null,
      itemCount: (data.items || []).length,
    };
  },
};
