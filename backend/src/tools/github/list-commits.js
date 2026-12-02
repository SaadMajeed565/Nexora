// GitHub — List commits. Self-contained: only requires octokit + zod.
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
  name: 'List commits',
  write: false,
  description: 'Lists recent commits in a repo, optionally on one branch.',
  input: z.object({
    owner: z.string().min(1, 'A repo owner is required'),
    repo: z.string().min(1, 'A repo name is required'),
    branch: z.string().optional(),
    limit: z.number().int().min(1).max(100).optional().default(20),
  }),
  run: async (credentials, input) => {
    const octokit = getClient(credentials);
    const { data } = await octokit.rest.repos.listCommits({
      owner: input.owner,
      repo: input.repo,
      ...(input.branch ? { sha: input.branch } : {}),
      per_page: input.limit,
    });
    return {
      commits: data.map((c) => ({
        sha: c.sha,
        message: c.commit ? c.commit.message : null,
        author: c.commit && c.commit.author ? c.commit.author.name : null,
        date: c.commit && c.commit.author ? c.commit.author.date : null,
        url: c.html_url,
      })),
      count: data.length,
    };
  },
};
