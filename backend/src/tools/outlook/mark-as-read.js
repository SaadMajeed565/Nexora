// Outlook — Mark as read. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Mark as read',
  write: true,
  description: 'Marks an Outlook email as read or unread.',
  input: z.object({
    messageId: z.string().min(1, 'A message id is required'),
    isRead: z.boolean().optional().default(true),
  }),
  run: async (credentials, input) => {
    const res = await graphFetch(credentials, `/me/messages/${encodeURIComponent(input.messageId)}`, { method: 'PATCH', body: JSON.stringify({ isRead: input.isRead }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`outlook: mark failed (${res.status}): ${(data.error && data.error.message) || 'unknown error'}`);
    return { id: data.id || input.messageId, isRead: input.isRead };
  },
};
