// Google Forms — Get response. Self-contained: only requires googleapis +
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
  name: 'Get response',
  write: false,
  description: 'Returns one form response with its answers.',
  input: z.object({
    formId: z.string().min(1, 'A form id is required'),
    responseId: z.string().min(1, 'A response id is required'),
  }),
  run: async (credentials, input) => {
    const forms = google.forms({ version: 'v1', auth: getAuth(credentials) });
    let data;
    try {
      ({ data } = await forms.forms.responses.get({ formId: input.formId, responseId: input.responseId }));
    } catch (err) {
      throw new Error(`google-forms: get response failed: ${err.message}`);
    }
    const answers = {};
    for (const [questionId, answer] of Object.entries(data.answers || {})) {
      const textAnswers = (answer.textAnswers && answer.textAnswers.answers) || [];
      answers[questionId] = textAnswers.map((a) => a.value).filter((v) => v !== undefined);
    }
    return {
      responseId: data.responseId,
      createTime: data.createTime || null,
      lastSubmittedTime: data.lastSubmittedTime || null,
      respondentEmail: data.respondentEmail || null,
      answers,
    };
  },
};
