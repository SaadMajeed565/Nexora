// PDF — Merge PDFs. Self-contained: only requires pdf-lib + zod. Copyable
// verbatim into a generated agent project — no Nexora backend imports, no
// sibling tool files. This tool works entirely locally, so it takes no
// credentials.
//
// Expected credentials: none.
const { PDFDocument } = require('pdf-lib');
const { z } = require('zod');

// Decodes one base64 input and proves it is a PDF before pdf-lib sees it:
// Buffer.from(..., 'base64') silently skips bad characters, so the alphabet
// and the '%PDF-' magic bytes are checked explicitly. Every failure is a
// named InvalidPdfError, never a raw parser crash.
function decodePdf(base64, label) {
  const cleaned = typeof base64 === 'string' ? base64.replace(/\s+/g, '') : '';
  if (!cleaned || cleaned.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned)) {
    const err = new Error(`Invalid PDF: ${label} is not valid base64`);
    err.name = 'InvalidPdfError';
    throw err;
  }
  const bytes = Buffer.from(cleaned, 'base64');
  if (bytes.length < 5 || bytes.subarray(0, 5).toString('latin1') !== '%PDF-') {
    const err = new Error(`Invalid PDF: ${label} is not a PDF document`);
    err.name = 'InvalidPdfError';
    throw err;
  }
  return bytes;
}

async function loadPdf(base64, label) {
  const bytes = decodePdf(base64, label);
  try {
    return await PDFDocument.load(bytes);
  } catch (e) {
    const err = new Error(`Invalid PDF: ${label} could not be parsed (${e.message})`);
    err.name = 'InvalidPdfError';
    throw err;
  }
}

module.exports = {
  toolkit: 'pdf',
  name: 'Merge PDFs',
  write: true,
  description: 'Merges two or more base64-encoded PDF documents into one PDF, in input order, and returns it base64-encoded.',
  input: z.object({
    pdfs: z
      .array(z.string().min(1, 'Base64-encoded PDF content is required'))
      .min(2, 'At least two PDFs are required to merge'),
  }),
  run: async (credentials, input) => {
    const merged = await PDFDocument.create();
    let totalPages = 0;
    for (let i = 0; i < input.pdfs.length; i++) {
      const source = await loadPdf(input.pdfs[i], `pdfs[${i}]`);
      const copied = await merged.copyPages(source, source.getPageIndices());
      for (const page of copied) merged.addPage(page);
      totalPages += source.getPageCount();
    }
    const bytes = await merged.save();
    return {
      pdf: Buffer.from(bytes).toString('base64'),
      pages: totalPages,
      count: input.pdfs.length,
    };
  },
};
