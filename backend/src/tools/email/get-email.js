// Email — Get email. Self-contained: only requires imapflow + zod.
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
  name: 'Get email',
  write: false,
  description: 'Fetches one email in full (envelope + plain source) by UID from an IMAP mailbox.',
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
        const msg = await client.fetchOne(String(input.uid), { envelope: true, source: true }, { uid: true });
        if (!msg) throw new Error(`email: no message with uid ${input.uid} in ${input.mailbox}`);
        const env = msg.envelope || {};
        return { uid: msg.uid, subject: env.subject || null, from: env.from && env.from[0] ? env.from[0].address || null : null, date: env.date ? new Date(env.date).toISOString() : null, source: msg.source ? msg.source.toString('utf8') : '' };
      } finally { lock.release(); }
    } finally {
      await client.logout().catch(() => {});
    }
  },
};
