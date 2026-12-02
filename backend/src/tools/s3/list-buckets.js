// Amazon S3 — List buckets. Self-contained: only requires @aws-sdk/client-s3
// + zod. Copyable verbatim into a generated agent project — no Nexora
// backend imports, no sibling tool files. Credentials are passed in by the
// caller (from the secrets store); this file never reads process.env and
// never hardcodes a key.
//
// Expected credentials: { accessKeyId, secretAccessKey, region, endpoint? }
// (endpoint is optional and only needed for S3-compatible storage).
const { S3Client, ListBucketsCommand } = require('@aws-sdk/client-s3');
const { z } = require('zod');

function getClient(credentials) {
  const { accessKeyId, secretAccessKey, region, endpoint } = credentials || {};
  if (!accessKeyId || !secretAccessKey || !region) {
    throw new Error('s3: credentials are required (accessKeyId, secretAccessKey, region)');
  }
  return new S3Client({
    region,
    credentials: { accessKeyId, secretAccessKey },
    ...(endpoint ? { endpoint, forcePathStyle: true } : {}),
  });
}

module.exports = {
  toolkit: 's3',
  name: 'List buckets',
  write: false,
  description: 'Lists the S3 buckets owned by the account.',
  input: z.object({}),
  run: async (credentials, input) => {
    const client = getClient(credentials);
    const res = await client.send(new ListBucketsCommand({}));
    const buckets = (res.Buckets || []).map((b) => ({
      name: b.Name,
      createdAt: b.CreationDate ? b.CreationDate.toISOString() : null,
    }));
    return { buckets, count: buckets.length };
  },
};
