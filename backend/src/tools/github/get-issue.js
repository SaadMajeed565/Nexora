// GitHub — Get issue. Self-contained: only requires octokit + zod.
// Copyable verbatim into a generated agent project — no Nexora backend
// imports, no sibling tool files. Credentials are passed in by the caller
// (from the secrets store); this file never reads process.env and never
// hardcodes a key.
//
// Expected credentials: { token } (a GitHub personal access token or
// fine-grained token with repo access).
const { Octokit } = require('octokit');
const { z } = require('zod');

function getClient(credentials) {
  const { token } = credentials || {};
  if (!token) {
    throw new Error('github: credentials are required (token)');
  }
  return new Octokit({ auth: token });
}

module.exports = {
  toolkit: 'github',
  name: 'Get issue',
  write: false,
  description: 'Gets one issue from a repo by number.',
  input: z.object({
    owner: z.string().min(1, 'A repo owner is required'),
    repo: z.string().min(1, 'A repo name is required'),
    issueNumber: z.number().int().min(1, 'An issue number is required'),
  }),
  run: async (credentials, input) => {
    const octokit = getClient(credentials);
    const { data } = await octokit.rest.issues.get({
      owner: input.owner,
      repo: input.repo,
      issue_number: input.issueNumber,
    });
    return {
      number: data.number,
      title: data.title,
      body: data.body || null,
      state: data.state,
      labels: (data.labels || []).map((l) => (typeof l === 'string' ? l : l.name)),
      assignees: (data.assignees || []).map((a) => a.login),
      author: data.user ? data.user.login : null,
      url: data.html_url,
      createdAt: data.created_at,
      updatedAt: data.updated_at,
    };
  },
};
