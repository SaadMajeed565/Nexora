// GitHub — List pull requests. Self-contained: only requires octokit + zod.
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
  name: 'List pull requests',
  write: false,
  description: 'Lists pull requests in a repo.',
  input: z.object({
    owner: z.string().min(1, 'A repo owner is required'),
    repo: z.string().min(1, 'A repo name is required'),
    state: z.enum(['open', 'closed', 'all']).optional().default('open'),
    limit: z.number().int().min(1).max(100).optional().default(30),
  }),
  run: async (credentials, input) => {
    const octokit = getClient(credentials);
    const { data } = await octokit.rest.pulls.list({
      owner: input.owner,
      repo: input.repo,
      state: input.state,
      per_page: input.limit,
    });
    return {
      pullRequests: data.map((p) => ({
        number: p.number,
        title: p.title,
        state: p.state,
        draft: Boolean(p.draft),
        author: p.user ? p.user.login : null,
        head: p.head ? p.head.ref : null,
        base: p.base ? p.base.ref : null,
        url: p.html_url,
      })),
      count: data.length,
    };
  },
};
