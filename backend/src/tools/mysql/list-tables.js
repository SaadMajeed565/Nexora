// MySQL — List tables. Self-contained: only requires mysql2/promise + zod.
// Copyable verbatim into a generated agent project — no Nexora backend
// imports, no sibling tool files. Credentials are passed in by the caller
// (from the secrets store); this file never reads process.env and never
// hardcodes a key.
//
// Expected credentials: { host, port, user, password, database }.
// The query takes no user input at all: it lists the tables of the
// database named in the credentials.
const mysql = require('mysql2/promise');
const { z } = require('zod');

async function getConnection(credentials) {
  const { host, user, database } = credentials || {};
  if (!host || !user || !database) {
    throw new Error('mysql: credentials are required (host, user, database)');
  }
  return mysql.createConnection({
    host,
    port: credentials.port || 3306,
    user,
    password: credentials.password,
    database,
  });
}

module.exports = {
  toolkit: 'mysql',
  name: 'List tables',
  write: false,
  description: 'Lists the tables in the MySQL database from the credentials.',
  input: z.object({}),
  run: async (credentials, input) => {
    const conn = await getConnection(credentials);
    try {
      const [rows] = await conn.query('SHOW TABLES');
      // SHOW TABLES returns one column whose name depends on the
      // database, so take the first value of each row.
      const tables = rows.map((r) => String(Object.values(r)[0]));
      return { tables, count: tables.length };
    } finally {
      await conn.end();
    }
  },
};
