// Email — Search emails. Self-contained: only requires imapflow + zod.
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
  name: 'Search emails',
  write: false,
  description: 'Searches an IMAP mailbox by sender, subject and/or date and returns matching message UIDs.',
  input: z.object({
    mailbox: z.string().min(1).optional().default('INBOX'),
    from: z.string().optional(),
    subject: z.string().optional(),
    since: z.string().optional(),
    limit: z.number().int().min(1).max(200).optional().default(50),
  }),
  run: async (credentials, input) => {
    const client = getClient(credentials);
    await client.connect();
    try {
      const lock = await client.getMailboxLock(input.mailbox);
      try {
        const criteria = {};
        if (input.from) criteria.from = input.from;
        if (input.subject) criteria.subject = input.subject;
        if (input.since) criteria.since = new Date(input.since);
        const uids = (await client.search(criteria, { uid: true })) || [];
        const sliced = uids.slice(-input.limit).reverse();
        return { uids: sliced, count: sliced.length, totalMatches: uids.length };
      } finally { lock.release(); }
    } finally {
      await client.logout().catch(() => {});
    }
  },
};
