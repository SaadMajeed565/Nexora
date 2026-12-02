// Twilio — Send SMS. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Send SMS',
  write: true,
  description: 'Sends an SMS message via Twilio.',
  input: z.object({
    to: z.string().min(1, 'A destination number is required'),
    from: z.string().min(1, 'A Twilio sender number is required'),
    body: z.string().min(1, 'A message body is required'),
  }),
  run: async (credentials, input) => {
    const { accountSid, authToken } = getCredentials(credentials);
    const auth = Buffer.from(`${accountSid}:${authToken}`).toString('base64');
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ To: input.to, From: input.from, Body: input.body }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`twilio: send sms failed (${res.status}): ${(data && data.message) || 'unknown error'}`);
    }
    return {
      sid: data.sid,
      status: data.status,
    };
  },
};
