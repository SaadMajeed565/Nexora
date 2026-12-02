// Salesforce — Delete record. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'Delete record',
  write: true,
  description: 'Deletes one Salesforce record of any object type.',
  input: z.object({
    object: z.string().min(1, 'An object type is required'),
    recordId: z.string().min(1, 'A record id is required'),
  }),
  run: async (credentials, input) => {
    const { accessToken, instanceUrl } = getCredentials(credentials);
    const base = instanceUrl.replace(/\/+$/, '');
    const res = await fetch(`${base}/services/data/${API_VERSION}/sobjects/${input.object}/${input.recordId}`, {
      method: 'DELETE',
      headers: sfHeaders(accessToken),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`salesforce: delete record failed (${res.status}): ${sfError(data)}`);
    }
    return { id: input.recordId, deleted: true };
  },
};
