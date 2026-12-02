// MongoDB — List collections. Self-contained: only requires mongodb + zod.
// Copyable verbatim into a generated agent project — no Nexora backend
// imports, no sibling tool files. Credentials are passed in by the caller
// (from the secrets store); this file never reads process.env and never
// hardcodes a key.
//
// Expected credentials: { uri } (a MongoDB connection string, e.g. an
// Atlas URI). The client connects per call and is always closed.
const { MongoClient } = require('mongodb');
const { z } = require('zod');

function getClient(credentials) {
  const { uri } = credentials || {};
  if (!uri) {
    throw new Error('mongodb: a connection string (uri) is required');
  }
  return new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
}

module.exports = {
  toolkit: 'mongodb',
  name: 'List collections',
  write: false,
  description: 'Lists the collections in a MongoDB database.',
  input: z.object({
    database: z.string().min(1, 'A database name is required'),
  }),
  run: async (credentials, input) => {
    const client = getClient(credentials);
    try {
      await client.connect();
      const cols = await client.db(input.database).listCollections().toArray();
      const collections = cols.map((c) => ({ name: c.name, type: c.type || 'collection' }));
      return { collections, count: collections.length };
    } finally {
      await client.close();
    }
  },
};
