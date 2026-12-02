// Twilio — List messages. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { accountSid, authToken } (Twilio account SID and auth token).
const { z } = require('zod');

function getCredentials(credentials) {
  const { accountSid, authToken } = credentials || {};
  if (!accountSid || !authToken) {
    throw new Error('twilio: credentials are required (accountSid, authToken)');
  }
  return { accountSid, authToken };
}

module.exports = {
  toolkit: 'twilio',
  name: 'List messages',
  write: false,
  description: 'Lists recent SMS messages on the Twilio account.',
  input: z.object({
    limit: z.number().int().min(1).max(100).optional().default(20),
  }),
  run: async (credentials, input) => {
    const { accountSid, authToken } = getCredentials(credentials);
    const auth = Buffer.from(`${accountSid}:${authToken}`).toString('base64');
    const res = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json?PageSize=${input.limit}`,
      {
        headers: { Authorization: `Basic ${auth}` },
      }
    );
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`twilio: list messages failed (${res.status}): ${(data && data.message) || 'unknown error'}`);
    }
    return {
      messages: (data.messages || []).map((m) => ({
        sid: m.sid,
        to: m.to,
        from: m.from,
        status: m.status,
        body: m.body,
      })),
    };
  },
};
