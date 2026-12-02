// Amazon S3 — Signed upload URL. Self-contained: only requires
// @aws-sdk/client-s3, @aws-sdk/s3-request-presigner + zod. Copyable
// verbatim into a generated agent project — no Nexora backend imports, no
// sibling tool files. Credentials are passed in by the caller (from the
// secrets store); this file never reads process.env and never hardcodes
// a key.
//
// Expected credentials: { accessKeyId, secretAccessKey, region, endpoint? }
// (endpoint is optional and only needed for S3-compatible storage).
const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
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
  name: 'Signed upload URL',
  write: false,
  description: 'Creates a temporary signed URL that lets a client upload a file directly to an S3 bucket.',
  input: z.object({
    bucket: z.string().min(1, 'A bucket name is required'),
    key: z.string().min(1, 'An object key is required'),
    contentType: z.string().optional(),
    expiresSeconds: z.number().int().min(60).max(604800).optional().default(3600),
  }),
  run: async (credentials, input) => {
    const client = getClient(credentials);
    const url = await getSignedUrl(
      client,
      new PutObjectCommand({
        Bucket: input.bucket,
        Key: input.key,
        ...(input.contentType ? { ContentType: input.contentType } : {}),
      }),
      { expiresIn: input.expiresSeconds }
    );
    return { url, expiresSeconds: input.expiresSeconds };
  },
};
