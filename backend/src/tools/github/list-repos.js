// GitHub — List repos. Self-contained: only requires octokit + zod.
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
  name: 'List repos',
  write: false,
  description: 'Lists repos for a user, or for the authenticated user when no username is given.',
  input: z.object({
    username: z.string().min(1).optional(),
    limit: z.number().int().min(1).max(100).optional().default(30),
  }),
  run: async (credentials, input) => {
    const octokit = getClient(credentials);
    const { data } = input.username
      ? await octokit.rest.repos.listForUser({ username: input.username, per_page: input.limit })
      : await octokit.rest.repos.listForAuthenticatedUser({ per_page: input.limit });
    return {
      repos: data.map((r) => ({
        name: r.name,
        fullName: r.full_name,
        private: Boolean(r.private),
        description: r.description || null,
        defaultBranch: r.default_branch,
        url: r.html_url,
      })),
      count: data.length,
    };
  },
};
