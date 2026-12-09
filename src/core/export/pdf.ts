// PDF export: a brand-new document, one page per input page at the original size, each page a single
// JPEG of the redacted raster. Nothing from the source file is carried over: no text layer, no
// annotations, no attachments, no document info (title, author, dates ...).
import { PDFDocument } from 'pdf-lib';
import { config } from '../../config';

export interface PdfPage {
  /** JPEG bytes of the redacted page. */
  jpeg: Uint8Array;
  /** Page size in PDF points (1/72 inch), as displayed (rotation applied). */
  widthPt: number;
  heightPt: number;
}

export async function buildPdf(pages: PdfPage[]): Promise<Blob> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.setProducer(config.output.producer);
  doc.setCreator(config.output.producer);
  for (const p of pages) {
    const image = await doc.embedJpg(p.jpeg);
    const page = doc.addPage([p.widthPt, p.heightPt]);
    page.drawImage(image, { x: 0, y: 0, width: p.widthPt, height: p.heightPt });
  }
  const bytes = await doc.save({ useObjectStreams: false });
  return new Blob([bytes as BlobPart], { type: 'application/pdf' });
}
