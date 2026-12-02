// Outlook — List messages. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { clientId, clientSecret, refreshToken } (Microsoft Graph OAuth — one Microsoft app registration covers Teams, Outlook and Excel.)
const { z } = require('zod');

async function getAccessToken(credentials) {
  const { clientId, clientSecret, refreshToken } = credentials || {};
  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error('outlook: Microsoft credentials are required (clientId, clientSecret, refreshToken)');
  }
  const res = await fetch('https://login.microsoftonline.com/common/oauth2/v2.0/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
      scope: 'https://graph.microsoft.com/.default',
    }).toString(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    throw new Error(
      `outlook: could not get a Microsoft access token (${res.status}): ${data.error_description || data.error || 'unknown error'}`
    );
  }
  return data.access_token;
}

async function graphFetch(credentials, path, options) {
  const token = await getAccessToken(credentials);
  const res = await fetch(`https://graph.microsoft.com/v1.0${path}`, {
    ...(options || {}),
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json',
      ...((options && options.headers) || {}),
    },
  });
  return res;
}

module.exports = {
  toolkit: 'outlook',
  name: 'List messages',
  write: false,
  description: 'Lists recent messages in an Outlook mail folder.',
  input: z.object({
    folder: z.string().min(1).optional().default('inbox'),
    maxResults: z.number().int().min(1).max(50).optional().default(10),
  }),
  run: async (credentials, input) => {
    const qs = new URLSearchParams({ $top: String(input.maxResults), $orderby: 'receivedDateTime desc', $select: 'id,subject,from,receivedDateTime,isRead' }).toString();
    const res = await graphFetch(credentials, `/me/mailFolders/${encodeURIComponent(input.folder)}/messages?${qs}`, { method: 'GET' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`outlook: list failed (${res.status}): ${(data.error && data.error.message) || 'unknown error'}`);
    const messages = (data.value || []).map((m) => ({ id: m.id, subject: m.subject || null, from: m.from && m.from.emailAddress ? m.from.emailAddress.address : null, receivedDateTime: m.receivedDateTime || null, isRead: !!m.isRead }));
    return { messages, count: messages.length };
  },
};
