// Jira — Transition issue. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { baseUrl, email, apiToken } (baseUrl = Jira site URL, email + apiToken used for Basic auth).
const { z } = require('zod');

function getCredentials(credentials) {
  const { baseUrl, email, apiToken } = credentials || {};
  if (!baseUrl || !email || !apiToken) {
    throw new Error('jira: credentials are required (baseUrl, email, apiToken)');
  }
  return { baseUrl, email, apiToken };
}

function jiraHeaders(email, apiToken) {
  return {
    Authorization: 'Basic ' + Buffer.from(email + ':' + apiToken).toString('base64'),
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
}

function jiraError(data) {
  return (data && data.errorMessages && data.errorMessages.join('; ')) || (data && data.message) || 'unknown error';
}

const adf = (text) => ({
  type: 'doc',
  version: 1,
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

module.exports = {
  toolkit: 'jira',
  name: 'Transition issue',
  write: true,
  description: 'Moves a Jira issue through a workflow transition.',
  input: z.object({
    issueKey: z.string().min(1, 'An issue key is required'),
    transitionId: z.string().min(1, 'A transition ID is required'),
  }),
  run: async (credentials, input) => {
    const { baseUrl, email, apiToken } = getCredentials(credentials);
    const base = baseUrl.replace(/\/+$/, '');
    const res = await fetch(`${base}/rest/api/3/issue/${encodeURIComponent(input.issueKey)}/transitions`, {
      method: 'POST',
      headers: jiraHeaders(email, apiToken),
      body: JSON.stringify({ transition: { id: input.transitionId } }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`jira: transition issue failed (${res.status}): ${jiraError(data)}`);
    }
    return { key: input.issueKey, transitionId: input.transitionId, transitioned: true };
  },
};
