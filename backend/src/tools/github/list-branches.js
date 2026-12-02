// GitHub — List branches. Self-contained: only requires octokit + zod.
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
  name: 'List branches',
  write: false,
  description: 'Lists branches in a repo.',
  input: z.object({
    owner: z.string().min(1, 'A repo owner is required'),
    repo: z.string().min(1, 'A repo name is required'),
    limit: z.number().int().min(1).max(100).optional().default(30),
  }),
  run: async (credentials, input) => {
    const octokit = getClient(credentials);
    const { data } = await octokit.rest.repos.listBranches({
      owner: input.owner,
      repo: input.repo,
      per_page: input.limit,
    });
    return {
      branches: data.map((b) => ({
        name: b.name,
        sha: b.commit ? b.commit.sha : null,
        protected: Boolean(b.protected),
      })),
      count: data.length,
    };
  },
};
