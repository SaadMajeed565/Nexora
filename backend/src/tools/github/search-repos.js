// GitHub — Search repos. Self-contained: only requires octokit + zod.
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
  name: 'Search repos',
  write: false,
  description: 'Searches GitHub repos by a search query (GitHub search syntax).',
  input: z.object({
    query: z.string().min(1, 'A search query is required'),
    limit: z.number().int().min(1).max(100).optional().default(20),
  }),
  run: async (credentials, input) => {
    const octokit = getClient(credentials);
    const { data } = await octokit.rest.search.repos({
      q: input.query,
      per_page: input.limit,
    });
    return {
      repos: (data.items || []).map((r) => ({
        name: r.name,
        fullName: r.full_name,
        description: r.description || null,
        stars: r.stargazers_count,
        url: r.html_url,
      })),
      totalCount: data.total_count,
    };
  },
};
