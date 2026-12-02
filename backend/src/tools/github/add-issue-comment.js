// GitHub — Add issue comment. Self-contained: only requires octokit + zod.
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
  name: 'Add issue comment',
  write: true,
  description: 'Adds a comment to an issue or pull request.',
  input: z.object({
    owner: z.string().min(1, 'A repo owner is required'),
    repo: z.string().min(1, 'A repo name is required'),
    issueNumber: z.number().int().min(1, 'An issue number is required'),
    body: z.string().min(1, 'A comment body is required'),
  }),
  run: async (credentials, input) => {
    const octokit = getClient(credentials);
    const { data } = await octokit.rest.issues.createComment({
      owner: input.owner,
      repo: input.repo,
      issue_number: input.issueNumber,
      body: input.body,
    });
    return { id: data.id, url: data.html_url };
  },
};
