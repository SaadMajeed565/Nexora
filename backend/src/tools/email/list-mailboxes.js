// Email — List mailboxes. Self-contained: only requires imapflow + zod.
// Copyable verbatim into a generated agent project — no Nexora backend
// imports, no sibling tool files. Credentials are passed in by the caller
// (from the secrets store); this file never reads process.env and never
// hardcodes a key.
//
// Expected credentials: { smtp: { ... }, imap: { host, port, secure, user, pass } } (these tools use only imap).
const { ImapFlow } = require('imapflow');
const { z } = require('zod');

function getClient(credentials) {
  const imap = (credentials && credentials.imap) || {};
  if (!imap.host || !imap.user || !imap.pass) {
    throw new Error('email: IMAP credentials are required (imap.host, imap.user, imap.pass)');
  }
  return new ImapFlow({
    host: imap.host,
    port: imap.port || 993,
    secure: imap.secure !== false,
    auth: { user: imap.user, pass: imap.pass },
    logger: false,
  });
}

module.exports = {
  toolkit: 'email',
  name: 'List mailboxes',
  write: false,
  description: 'Lists the mailboxes (folders) in the IMAP account.',
  input: z.object({

  }),
  run: async (credentials, input) => {
    const client = getClient(credentials);
    await client.connect();
    try {
      const boxes = await client.list();
      const mailboxes = (boxes || []).map((b) => ({ path: b.path, name: b.name, delimiter: b.delimiter || null }));
      return { mailboxes, count: mailboxes.length };
    } finally {
      await client.logout().catch(() => {});
    }
  },
};
