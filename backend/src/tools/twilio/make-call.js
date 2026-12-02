// Twilio — Make call. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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

async function twilioFetch(credentials, path, options) {
  const { accountSid, authToken } = getCredentials(credentials);
  const auth = Buffer.from(`${accountSid}:${authToken}`).toString('base64');
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${accountSid}${path}`, {
    ...(options || {}),
    headers: { Authorization: `Basic ${auth}`, ...((options && options.headers) || {}) },
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(`twilio: request failed (${res.status}): ${(data && data.message) || 'unknown error'}`);
  }
  return data;
}

module.exports = {
  toolkit: 'twilio',
  name: 'Make call',
  write: true,
  description: 'Places an outbound voice call via Twilio, reading TwiML from a URL.',
  input: z.object({
    to: z.string().min(1, 'A destination number is required (E.164)'),
    from: z.string().min(1, 'A Twilio caller number is required (E.164)'),
    twimlUrl: z.string().url('A publicly reachable TwiML URL is required'),
  }),
  run: async (credentials, input) => {
    const data = await twilioFetch(credentials, '/Calls.json', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ To: input.to, From: input.from, Url: input.twimlUrl }) });
    return { sid: data.sid, status: data.status };
  },
};
