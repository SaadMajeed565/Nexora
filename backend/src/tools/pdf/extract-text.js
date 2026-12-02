// PDF — Extract text. Self-contained: only requires pdf-parse + zod.
// Copyable verbatim into a generated agent project — no Nexora backend
// imports, no sibling tool files. This tool works entirely locally, so it
// takes no credentials.
//
// Expected credentials: none.
const pdf = require('pdf-parse');
const { z } = require('zod');

// Cap on returned text so a huge document cannot flood the model context.
const MAX_CONTENT_CHARS = 50000;

module.exports = {
  toolkit: 'pdf',
  name: 'Extract text',
  write: false,
  description: 'Extracts the text content from a base64-encoded PDF file.',
  input: z.object({
    contentBase64: z.string().min(1, 'Base64-encoded PDF content is required'),
  }),
  run: async (credentials, input) => {
    // pdf-parse's bundled pdf.js misreads pooled Node Buffers (a small
    // buffer can be a slice of a shared slab with a non-zero byteOffset,
    // and pdf.js then reads the wrong bytes and throws 'bad XRef
    // entry'). An exact Uint8Array copy always parses.
    const data = await pdf(new Uint8Array(Buffer.from(input.contentBase64, 'base64')));
    const text = data.text || '';
    if (text.length > MAX_CONTENT_CHARS) {
      return { text: text.slice(0, MAX_CONTENT_CHARS), pages: data.numpages, truncated: true };
    }
    return { text, pages: data.numpages };
  },
};
