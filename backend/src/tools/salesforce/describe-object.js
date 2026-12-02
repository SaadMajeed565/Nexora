// Salesforce — Describe object. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { accessToken, instanceUrl } (accessToken = OAuth access token, instanceUrl = the Salesforce instance base URL).
const { z } = require('zod');

const API_VERSION = 'v59.0';
function getCredentials(credentials) {
  const { accessToken, instanceUrl } = credentials || {};
  if (!accessToken || !instanceUrl) {
    throw new Error('salesforce: credentials are required (accessToken, instanceUrl)');
  }
  return { accessToken, instanceUrl };
}

function sfError(data) {
  return Array.isArray(data) ? (data[0] && data[0].message) || 'unknown error' : (data && data.message) || 'unknown error';
}

function sfHeaders(accessToken) {
  return {
    Authorization: 'Bearer ' + accessToken,
    'Content-Type': 'application/json',
  };
}

module.exports = {
  toolkit: 'salesforce',
  name: 'Describe object',
  write: false,
  description: 'Describes a Salesforce object: its fields, labels and types.',
  input: z.object({
    object: z.string().min(1, 'An object type is required'),
  }),
  run: async (credentials, input) => {
    const { accessToken, instanceUrl } = getCredentials(credentials);
    const base = instanceUrl.replace(/\/+$/, '');
    const res = await fetch(`${base}/services/data/${API_VERSION}/sobjects/${input.object}/describe`, {
      method: 'GET',
      headers: sfHeaders(accessToken),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`salesforce: describe object failed (${res.status}): ${sfError(data)}`);
    }
    const fields = (data.fields || []).map((f) => ({ name: f.name, label: f.label || null, type: f.type || null }));
    return { name: data.name, label: data.label || null, fields, count: fields.length };
  },
};
