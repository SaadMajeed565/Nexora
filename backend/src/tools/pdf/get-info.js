// PDF — Get info. Self-contained: only requires pdf-parse + zod.
// Copyable verbatim into a generated agent project — no Nexora backend
// imports, no sibling tool files. This tool works entirely locally, so it
// takes no credentials.
//
// Expected credentials: none.
const pdf = require('pdf-parse');
const { z } = require('zod');

module.exports = {
  toolkit: 'pdf',
  name: 'Get info',
  write: false,
  description: 'Returns page count and document metadata for a base64-encoded PDF file.',
  input: z.object({
    contentBase64: z.string().min(1, 'Base64-encoded PDF content is required'),
  }),
  run: async (credentials, input) => {
    // Same Uint8Array copy as Extract text: pdf-parse's bundled pdf.js
    // misreads pooled Node Buffers with a non-zero byteOffset.
    const data = await pdf(new Uint8Array(Buffer.from(input.contentBase64, 'base64')));
    return {
      pages: data.numpages,
      version: data.version || null,
      info: data.info || null,
      metadata: data.metadata || null,
    };
  },
};
