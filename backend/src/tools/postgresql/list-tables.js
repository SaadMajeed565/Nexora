// PostgreSQL — List tables. Self-contained: only requires pg + zod.
// Copyable verbatim into a generated agent project — no Nexora backend
// imports, no sibling tool files. Credentials are passed in by the caller
// (from the secrets store); this file never reads process.env and never
// hardcodes a key.
//
// Expected credentials: { host, port, user, password, database }.
// The schema name is bound as a $1 parameter, never interpolated.
const { Client } = require('pg');
const { z } = require('zod');

const IDENTIFIER = /^[A-Za-z0-9_]+$/;

async function getClient(credentials) {
  const { host, user, database } = credentials || {};
  if (!host || !user || !database) {
    throw new Error('postgresql: credentials are required (host, user, database)');
  }
  const client = new Client({
    host,
    port: credentials.port || 5432,
    user,
    password: credentials.password,
    database,
  });
  await client.connect();
  return client;
}

module.exports = {
  toolkit: 'postgresql',
  name: 'List tables',
  write: false,
  description: 'Lists the tables in a PostgreSQL schema (public by default).',
  input: z.object({
    schema: z.string().min(1).optional().default('public'),
  }),
  run: async (credentials, input) => {
    if (!IDENTIFIER.test(input.schema)) {
      throw new Error(`postgresql: invalid schema name: ${input.schema}`);
    }
    const client = await getClient(credentials);
    try {
      const res = await client.query(
        'SELECT table_name FROM information_schema.tables WHERE table_schema = $1 AND table_type = $2 ORDER BY table_name',
        [input.schema, 'BASE TABLE']
      );
      const tables = res.rows.map((r) => r.table_name);
      return { tables, count: tables.length };
    } finally {
      await client.end();
    }
  },
};
