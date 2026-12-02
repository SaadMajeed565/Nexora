// GitHub — Get pull request. Self-contained: only requires octokit + zod.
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
  name: 'Get pull request',
  write: false,
  description: 'Gets one pull request from a repo by number.',
  input: z.object({
    owner: z.string().min(1, 'A repo owner is required'),
    repo: z.string().min(1, 'A repo name is required'),
    pullNumber: z.number().int().min(1, 'A pull request number is required'),
  }),
  run: async (credentials, input) => {
    const octokit = getClient(credentials);
    const { data } = await octokit.rest.pulls.get({
      owner: input.owner,
      repo: input.repo,
      pull_number: input.pullNumber,
    });
    return {
      number: data.number,
      title: data.title,
      body: data.body || null,
      state: data.state,
      draft: Boolean(data.draft),
      merged: Boolean(data.merged),
      mergeable: data.mergeable,
      author: data.user ? data.user.login : null,
      head: data.head ? data.head.ref : null,
      base: data.base ? data.base.ref : null,
      additions: data.additions,
      deletions: data.deletions,
      changedFiles: data.changed_files,
      url: data.html_url,
    };
  },
};
