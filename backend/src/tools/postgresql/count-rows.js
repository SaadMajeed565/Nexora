// PostgreSQL — Count rows. Self-contained: only requires pg + zod.
// Copyable verbatim into a generated agent project — no Nexora backend
// imports, no sibling tool files. Credentials are passed in by the caller
// (from the secrets store); this file never reads process.env and never
// hardcodes a key.
//
// Expected credentials: { host, port, user, password, database }.
// Values are ALWAYS bound as $1, $2, ... parameters, never interpolated;
// table and column names cannot be parameters in SQL, so they are
// validated against a strict identifier pattern instead.
const { Client } = require('pg');
const { z } = require('zod');

const IDENTIFIER = /^[A-Za-z0-9_]+$/;

function assertIdentifier(name, what) {
  if (!IDENTIFIER.test(name)) {
    throw new Error(`postgresql: invalid ${what} name: ${name}`);
  }
}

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

function whereClause(filter, startAt) {
  const keys = Object.keys(filter || {});
  keys.forEach((k) => assertIdentifier(k, 'column'));
  return {
    clause: keys.map((k, i) => `"${k}" = $${startAt + i}`).join(' AND '),
    values: keys.map((k) => filter[k]),
  };
}

module.exports = {
  toolkit: 'postgresql',
  name: 'Count rows',
  write: false,
  description: 'Counts rows in a PostgreSQL table matching a filter.',
  input: z.object({
    table: z.string().min(1, 'A table name is required'),
    filter: z.record(z.any()).optional().default({}),
  }),
  run: async (credentials, input) => {
    assertIdentifier(input.table, 'table');
    const client = await getClient(credentials);
    try {
      const { clause, values } = whereClause(input.filter, 1);
      const sql =
        `SELECT COUNT(*) AS count FROM "${input.table}"` + (clause ? ` WHERE ${clause}` : '');
      const res = await client.query(sql, values);
      // COUNT(*) comes back as a string from the pg driver.
      return { count: Number(res.rows[0] ? res.rows[0].count : 0) };
    } finally {
      await client.end();
    }
  },
};
