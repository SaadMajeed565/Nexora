// Amazon S3 — Copy object. Self-contained: only requires @aws-sdk/client-s3
// + zod. Copyable verbatim into a generated agent project — no Nexora
// backend imports, no sibling tool files. Credentials are passed in by the
// caller (from the secrets store); this file never reads process.env and
// never hardcodes a key.
//
// Expected credentials: { accessKeyId, secretAccessKey, region, endpoint? }
// (endpoint is optional and only needed for S3-compatible storage).
const { S3Client, CopyObjectCommand } = require('@aws-sdk/client-s3');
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
  name: 'Copy object',
  write: true,
  description: 'Copies an object within S3 (same or different bucket/key).',
  input: z.object({
    sourceBucket: z.string().min(1, 'A source bucket name is required'),
    sourceKey: z.string().min(1, 'A source object key is required'),
    destinationBucket: z.string().min(1, 'A destination bucket name is required'),
    destinationKey: z.string().min(1, 'A destination object key is required'),
  }),
  run: async (credentials, input) => {
    const client = getClient(credentials);
    // CopySource must be the source bucket/key, URI-encoded per segment.
    const copySource =
      encodeURIComponent(input.sourceBucket) +
      '/' +
      input.sourceKey.split('/').map(encodeURIComponent).join('/');
    const res = await client.send(
      new CopyObjectCommand({
        Bucket: input.destinationBucket,
        Key: input.destinationKey,
        CopySource: copySource,
      })
    );
    return {
      sourceBucket: input.sourceBucket,
      sourceKey: input.sourceKey,
      bucket: input.destinationBucket,
      key: input.destinationKey,
      etag: (res.CopyObjectResult && res.CopyObjectResult.ETag) || null,
    };
  },
};
