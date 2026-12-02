// Jira — List comments. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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
  name: 'List comments',
  write: false,
  description: 'Lists the comments on a Jira issue.',
  input: z.object({
    issueKey: z.string().min(1, 'An issue key is required'),
    maxResults: z.number().int().min(1).max(100).optional().default(20),
  }),
  run: async (credentials, input) => {
    const { baseUrl, email, apiToken } = getCredentials(credentials);
    const base = baseUrl.replace(/\/+$/, '');
    const res = await fetch(`${base}/rest/api/3/issue/${encodeURIComponent(input.issueKey)}/comment?maxResults=${input.maxResults}`, {
      method: 'GET',
      headers: jiraHeaders(email, apiToken),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`jira: list comments failed (${res.status}): ${jiraError(data)}`);
    }
    const comments = (data.comments || []).map((c) => {
      let text = null;
      try {
        const para = c.body && c.body.content && c.body.content[0];
        const node = para && para.content && para.content[0];
        text = node && node.text ? node.text : null;
      } catch (e) { text = null; }
      return { id: c.id, author: c.author ? c.author.displayName : null, text, created: c.created || null };
    });
    return { comments, count: comments.length, total: data.total || comments.length };
  },
};
