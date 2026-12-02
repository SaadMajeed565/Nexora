// Email — Delete email. Self-contained: only requires imapflow + zod.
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
  name: 'Delete email',
  write: true,
  description: 'Deletes an email from an IMAP mailbox by UID.',
  input: z.object({
    mailbox: z.string().min(1).optional().default('INBOX'),
    uid: z.number().int().min(1, 'A message UID is required'),
  }),
  run: async (credentials, input) => {
    const client = getClient(credentials);
    await client.connect();
    try {
      const lock = await client.getMailboxLock(input.mailbox);
      try {
        const deleted = await client.messageDelete(String(input.uid), { uid: true });
        return { deleted: !!deleted, uid: input.uid, mailbox: input.mailbox };
      } finally { lock.release(); }
    } finally {
      await client.logout().catch(() => {});
    }
  },
};
