// Amazon S3 — List files. Self-contained: only requires @aws-sdk/client-s3
// + zod. Copyable verbatim into a generated agent project — no Nexora
// backend imports, no sibling tool files. Credentials are passed in by the
// caller (from the secrets store); this file never reads process.env and
// never hardcodes a key.
//
// Expected credentials: { accessKeyId, secretAccessKey, region, endpoint? }
// (endpoint is optional and only needed for S3-compatible storage).
const { S3Client, ListObjectsV2Command } = require('@aws-sdk/client-s3');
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
  name: 'List files',
  write: false,
  description: 'Lists files in an S3 bucket, optionally under a key prefix.',
  input: z.object({
    bucket: z.string().min(1, 'A bucket name is required'),
    prefix: z.string().optional(),
    limit: z.number().int().min(1).max(1000).optional().default(100),
  }),
  run: async (credentials, input) => {
    const client = getClient(credentials);
    const res = await client.send(
      new ListObjectsV2Command({
        Bucket: input.bucket,
        ...(input.prefix ? { Prefix: input.prefix } : {}),
        MaxKeys: input.limit,
      })
    );
    const files = (res.Contents || []).map((o) => ({
      key: o.Key,
      size: o.Size,
      lastModified: o.LastModified ? o.LastModified.toISOString() : null,
    }));
    return { files, count: files.length };
  },
};
