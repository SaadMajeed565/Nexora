// PDF — Split PDF. Self-contained: only requires pdf-lib + zod. Copyable
// verbatim into a generated agent project — no Nexora backend imports, no
// sibling tool files. This tool works entirely locally, so it takes no
// credentials.
//
// Expected credentials: none.
const { PDFDocument } = require('pdf-lib');
const { z } = require('zod');

// Decodes the base64 input and proves it is a PDF before pdf-lib sees it:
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
  name: 'Split PDF',
  write: true,
  description: 'Splits a base64-encoded PDF into one single-page PDF per requested page. Pages are 1-based; omit pages (or pass an empty array) to split every page.',
  input: z.object({
    pdf: z.string().min(1, 'Base64-encoded PDF content is required'),
    pages: z.array(z.number().int().positive('Page numbers must be positive integers')).optional(),
  }),
  run: async (credentials, input) => {
    const source = await loadPdf(input.pdf, 'pdf');
    const totalPages = source.getPageCount();
    const wanted =
      input.pages && input.pages.length > 0
        ? input.pages
        : source.getPageIndices().map((i) => i + 1);
    for (const pageNumber of wanted) {
      if (pageNumber > totalPages) {
        const err = new Error(
          `Invalid page: page ${pageNumber} is out of range (document has ${totalPages} page${totalPages === 1 ? '' : 's'})`
        );
        err.name = 'InvalidPageError';
        throw err;
      }
    }
    const pdfs = [];
    for (const pageNumber of wanted) {
      const single = await PDFDocument.create();
      const [page] = await single.copyPages(source, [pageNumber - 1]);
      single.addPage(page);
      const bytes = await single.save();
      pdfs.push(Buffer.from(bytes).toString('base64'));
    }
    return { pdfs, pages: totalPages };
  },
};
