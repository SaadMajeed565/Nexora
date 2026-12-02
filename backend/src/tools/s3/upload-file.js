// Amazon S3 — Upload file. Self-contained: only requires @aws-sdk/client-s3
// + zod. Copyable verbatim into a generated agent project — no Nexora
// backend imports, no sibling tool files. Credentials are passed in by the
// caller (from the secrets store); this file never reads process.env and
// never hardcodes a key.
//
// Expected credentials: { accessKeyId, secretAccessKey, region, endpoint? }
// (endpoint is optional and only needed for S3-compatible storage).
const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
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
  name: 'Upload file',
  write: true,
  description: 'Uploads a base64-encoded file to an S3 bucket.',
  input: z.object({
    bucket: z.string().min(1, 'A bucket name is required'),
    key: z.string().min(1, 'An object key is required'),
    contentBase64: z.string().min(1, 'Base64-encoded file content is required'),
    contentType: z.string().optional(),
  }),
  run: async (credentials, input) => {
    const client = getClient(credentials);
    await client.send(
      new PutObjectCommand({
        Bucket: input.bucket,
        Key: input.key,
        Body: Buffer.from(input.contentBase64, 'base64'),
        ...(input.contentType ? { ContentType: input.contentType } : {}),
      })
    );
    return { bucket: input.bucket, key: input.key };
  },
};
