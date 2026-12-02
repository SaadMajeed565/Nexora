// PDF — Generate PDF. Self-contained: only requires pdfkit + zod. Copyable
// verbatim into a generated agent project — no Nexora backend imports, no
// sibling tool files. This tool works entirely locally, so it takes no
// credentials.
//
// Expected credentials: none.
const PDFDocument = require('pdfkit');
const { z } = require('zod');

module.exports = {
  toolkit: 'pdf',
  name: 'Generate PDF',
  write: false,
  description: 'Generates a simple PDF document from text and returns it base64-encoded.',
  input: z.object({
    title: z.string().optional(),
    text: z.string().min(1, 'Text content is required'),
    filename: z.string().optional().default('document.pdf'),
  }),
  run: async (credentials, input) => {
    const doc = new PDFDocument();
    const chunks = [];
    const finished = new Promise((resolve, reject) => {
      doc.on('data', (chunk) => chunks.push(chunk));
      doc.on('end', resolve);
      doc.on('error', reject);
    });
    if (input.title) {
      doc.fontSize(20).text(input.title);
      doc.moveDown();
    }
    doc.fontSize(12);
    for (const paragraph of String(input.text).split(/\n\n+/)) {
      doc.text(paragraph);
      doc.moveDown();
    }
    doc.end();
    await finished;
    const buffer = Buffer.concat(chunks);
    return {
      filename: input.filename,
      contentBase64: buffer.toString('base64'),
      sizeBytes: buffer.length,
    };
  },
};
