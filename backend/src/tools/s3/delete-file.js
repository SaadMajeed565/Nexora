// Amazon S3 — Delete file. Self-contained: only requires @aws-sdk/client-s3
// + zod. Copyable verbatim into a generated agent project — no Nexora
// backend imports, no sibling tool files. Credentials are passed in by the
// caller (from the secrets store); this file never reads process.env and
// never hardcodes a key.
//
// Expected credentials: { accessKeyId, secretAccessKey, region, endpoint? }
// (endpoint is optional and only needed for S3-compatible storage).
const { S3Client, DeleteObjectCommand } = require('@aws-sdk/client-s3');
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
  name: 'Delete file',
  write: true,
  description: 'Deletes a file from an S3 bucket.',
  input: z.object({
    bucket: z.string().min(1, 'A bucket name is required'),
    key: z.string().min(1, 'An object key is required'),
  }),
  run: async (credentials, input) => {
    const client = getClient(credentials);
    await client.send(
      new DeleteObjectCommand({ Bucket: input.bucket, Key: input.key })
    );
    return { deleted: true, key: input.key };
  },
};
