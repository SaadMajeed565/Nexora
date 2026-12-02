// MongoDB — Aggregate. Self-contained: only requires mongodb + zod.
// Copyable verbatim into a generated agent project — no Nexora backend
// imports, no sibling tool files. Credentials are passed in by the caller
// (from the secrets store); this file never reads process.env and never
// hardcodes a key.
//
// Expected credentials: { uri } (a MongoDB connection string, e.g. an
// Atlas URI). The client connects per call and is always closed.
//
// Safety: this is a read tool, so pipeline stages that write ($out,
// $merge) or run server-side JavaScript ($where, $function,
// $accumulator) are rejected at any depth before anything is sent.
const { MongoClient } = require('mongodb');
const { z } = require('zod');

function getClient(credentials) {
  const { uri } = credentials || {};
  if (!uri) {
    throw new Error('mongodb: a connection string (uri) is required');
  }
  return new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
}

const FORBIDDEN_KEYS = new Set(['$where', '$function', '$accumulator', '$out', '$merge']);

function assertSafePipeline(value) {
  if (!value || typeof value !== 'object') return;
  for (const [key, val] of Object.entries(value)) {
    if (FORBIDDEN_KEYS.has(key)) {
      throw new Error(`mongodb: ${key} is not allowed in aggregation pipelines`);
    }
    assertSafePipeline(val);
  }
}

module.exports = {
  toolkit: 'mongodb',
  name: 'Aggregate',
  write: false,
  description: 'Runs a read-only aggregation pipeline on a MongoDB collection.',
  input: z.object({
    database: z.string().min(1, 'A database name is required'),
    collection: z.string().min(1, 'A collection name is required'),
    pipeline: z
      .array(z.record(z.any()))
      .min(1, 'A pipeline with at least one stage is required')
      .max(20, 'A pipeline may have at most 20 stages'),
    limit: z.number().int().min(1).max(100).optional().default(20),
  }),
  run: async (credentials, input) => {
    assertSafePipeline(input.pipeline);
    const client = getClient(credentials);
    try {
      await client.connect();
      // Cap the result size server-side as well as in the return value.
      const pipeline = [...input.pipeline, { $limit: input.limit }];
      const docs = await client
        .db(input.database)
        .collection(input.collection)
        .aggregate(pipeline)
        .toArray();
      return { documents: docs, count: docs.length };
    } finally {
      await client.close();
    }
  },
};
