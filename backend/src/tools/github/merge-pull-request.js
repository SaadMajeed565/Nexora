// GitHub — Merge pull request. Self-contained: only requires octokit + zod.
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
  name: 'Merge pull request',
  write: true,
  description: 'Merges a pull request in a repo.',
  input: z.object({
    owner: z.string().min(1, 'A repo owner is required'),
    repo: z.string().min(1, 'A repo name is required'),
    pullNumber: z.number().int().min(1, 'A pull request number is required'),
    mergeMethod: z.enum(['merge', 'squash', 'rebase']).optional().default('merge'),
    commitTitle: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const octokit = getClient(credentials);
    const { data } = await octokit.rest.pulls.merge({
      owner: input.owner,
      repo: input.repo,
      pull_number: input.pullNumber,
      merge_method: input.mergeMethod,
      ...(input.commitTitle ? { commit_title: input.commitTitle } : {}),
    });
    return { merged: data.merged, sha: data.sha || null, message: data.message || null };
  },
};
