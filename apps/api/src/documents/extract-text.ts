/**
 * Text from a PDF or Word (.docx) file, for search (2 Jan). Scanned PDFs and photos have none;
 * OCR is for later. Kept under Postgres's tsvector size limit.
 */
const MAX_CHARS = 400_000;

export async function extractText(buffer: Buffer, mimeType: string): Promise<string> {
  let text = '';
  if (mimeType === 'application/pdf') {
    const { extractText: pdfText, getDocumentProxy } = await import('unpdf');
    const pdf = await getDocumentProxy(new Uint8Array(buffer));
    text = (await pdfText(pdf, { mergePages: true })).text;
  } else if (
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    const mammoth = await import('mammoth');
    text = (await mammoth.extractRawText({ buffer })).value;
  } else if (mimeType === 'text/plain') {
    text = buffer.toString('utf8');
  }
  return text
    .replaceAll('\0', '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_CHARS);
}
