// Gmail — Forward email. Self-contained: only requires googleapis +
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

function toBase64Url(buf) {
  return Buffer.from(buf)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function safeHeader(value, field) {
  const v = String(value);
  if (/[\r\n]/.test(v)) {
    throw new Error(`gmail: ${field} must not contain line breaks`);
  }
  return v;
}

function encodeSubject(subject) {
  return /^[\x20-\x7e]*$/.test(subject)
    ? subject
    : `=?UTF-8?B?${Buffer.from(subject, 'utf8').toString('base64')}?=`;
}

function encodeBody(body) {
  return Buffer.from(body, 'utf8')
    .toString('base64')
    .replace(/(.{76})/g, '$1\r\n');
}

function buildRaw({ to, subject, body, inReplyTo }) {
  const lines = [
    `To: ${safeHeader(to, 'to')}`,
    `Subject: ${encodeSubject(safeHeader(subject, 'subject'))}`,
    'MIME-Version: 1.0',
  ];
  if (inReplyTo) {
    const ref = safeHeader(inReplyTo, 'inReplyTo');
    lines.push(`In-Reply-To: ${ref}`, `References: ${ref}`);
  }
  lines.push(
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    encodeBody(body)
  );
  return toBase64Url(lines.join('\r\n'));
}

function decodeBase64Url(s) {
  return Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
}

function findTextPart(payload) {
  if (!payload) return '';
  if (payload.body && payload.body.data) return decodeBase64Url(payload.body.data);
  if (Array.isArray(payload.parts)) {
    for (const part of payload.parts) {
      if (part.mimeType === 'text/plain' && part.body && part.body.data) {
        return decodeBase64Url(part.body.data);
      }
    }
    for (const part of payload.parts) {
      const text = findTextPart(part);
      if (text) return text;
    }
  }
  return '';
}

function headerValue(headers, name) {
  const h = (headers || []).find((x) => String(x.name).toLowerCase() === name.toLowerCase());
  return h ? h.value : '';
}

module.exports = {
  toolkit: 'gmail',
  name: 'Forward email',
  write: true,
  description: 'Forwards an existing email, with its body, to a new recipient.',
  input: z.object({
    messageId: z.string().min(1, 'A message id to forward is required'),
    to: z.string().min(1, 'A recipient address is required'),
    note: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const gmail = google.gmail({ version: 'v1', auth: getAuth(credentials) });
    const { data: original } = await gmail.users.messages.get({
      userId: 'me',
      id: input.messageId,
      format: 'full',
    });
    const headers = (original.payload && original.payload.headers) || [];
    const subject = headerValue(headers, 'Subject');
    const fwdSubject = /^fwd:/i.test(subject) ? subject : `Fwd: ${subject}`;
    const originalBody = findTextPart(original.payload);
    const body = [input.note, '', '---------- Forwarded message ----------', originalBody]
      .filter((part) => part !== undefined && part !== null)
      .join('\n');
    const raw = buildRaw({ to: input.to, subject: fwdSubject, body });
    const { data } = await gmail.users.messages.send({
      userId: 'me',
      requestBody: { raw },
    });
    return { id: data.id, threadId: data.threadId };
  },
};
