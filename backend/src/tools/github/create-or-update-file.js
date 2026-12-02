// GitHub — Create or update file. Self-contained: only requires octokit + zod.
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
  name: 'Create or update file',
  write: true,
  description: 'Creates a file in a repo, or updates it when the current file SHA is given.',
  input: z.object({
    owner: z.string().min(1, 'A repo owner is required'),
    repo: z.string().min(1, 'A repo name is required'),
    path: z.string().min(1, 'A file path in the repo is required'),
    message: z.string().min(1, 'A commit message is required'),
    content: z.string().min(1, 'File text content is required'),
    branch: z.string().optional(),
    // Required by the GitHub API when updating an existing file: the SHA
    // of the file being replaced (from Read file / Get repo contents).
    sha: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const octokit = getClient(credentials);
    const { data } = await octokit.rest.repos.createOrUpdateFileContents({
      owner: input.owner,
      repo: input.repo,
      path: input.path,
      message: input.message,
      content: Buffer.from(input.content, 'utf8').toString('base64'),
      ...(input.branch ? { branch: input.branch } : {}),
      ...(input.sha ? { sha: input.sha } : {}),
    });
    return {
      path: data.content ? data.content.path : input.path,
      sha: data.content ? data.content.sha : null,
      commitSha: data.commit ? data.commit.sha : null,
      url: data.content ? data.content.html_url : null,
    };
  },
};
