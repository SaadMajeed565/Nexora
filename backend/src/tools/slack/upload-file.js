// Slack — Upload file. Self-contained: only requires @slack/web-api +
// zod. Copyable verbatim into a generated agent project — no Nexora backend
// imports, no sibling tool files. Credentials are passed in by the caller
// (from the secrets store); this file never reads process.env and never
// hardcodes a key.
//
// Expected credentials: { botToken } (a Slack bot token, xoxb-...).
const { WebClient } = require('@slack/web-api');
const { z } = require('zod');

function getClient(credentials) {
  const { botToken } = credentials || {};
  if (!botToken) {
    throw new Error('slack: credentials are required (botToken)');
  }
  return new WebClient(botToken);
}

module.exports = {
  toolkit: 'slack',
  name: 'Upload file',
  write: true,
  description: 'Uploads a text file to a Slack channel.',
  input: z.object({
    channel: z.string().min(1, 'A channel id is required'),
    filename: z.string().min(1, 'A filename is required'),
    content: z.string().min(1, 'File content is required'),
  }),
  run: async (credentials, input) => {
    const client = getClient(credentials);
    const res = await client.files.uploadV2({ channel_id: input.channel, filename: input.filename, content: input.content });
    const f = (res.files && res.files[0]) || {};
    return { fileId: f.id || null, name: f.name || input.filename };
  },
};
