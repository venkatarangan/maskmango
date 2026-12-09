import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { maskedFileName } from '../../src/core/export/filename';
import { buildPdf } from '../../src/core/export/pdf';

// A 1x1 white JPEG.
const JPEG = Uint8Array.from(
  Buffer.from(
    '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=',
    'base64',
  ),
);

describe('maskedFileName', () => {
  it('adds -masked before the extension', () => {
    expect(maskedFileName('scan.png')).toBe('scan-masked.png');
    expect(maskedFileName('My Aadhaar.final.JPG')).toBe('My Aadhaar.final-masked.jpg');
    expect(maskedFileName('doc.pdf', 'application/pdf')).toBe('doc-masked.pdf');
  });
  it('strips folders and handles missing extensions', () => {
    expect(maskedFileName('C:\\Users\\me\\photo.webp')).toBe('photo-masked.webp');
    expect(maskedFileName('/tmp/a/b.jpeg')).toBe('b-masked.jpeg');
    expect(maskedFileName('noext', 'image/png')).toBe('noext-masked.png');
    expect(maskedFileName('.hidden')).toBe('.hidden-masked.bin');
  });
  it('follows the real output type (a browser that cannot encode WebP returns PNG)', () => {
    expect(maskedFileName('pic.webp', 'image/png')).toBe('pic-masked.png');
    expect(maskedFileName('pasted-image', 'image/jpeg')).toBe('pasted-image-masked.jpg');
  });
});

describe('buildPdf', () => {
  it('makes one page per input at the given size, with only our producer in the metadata', async () => {
    const blob = await buildPdf([
      { jpeg: JPEG, widthPt: 595, heightPt: 842 },
      { jpeg: JPEG, widthPt: 842, heightPt: 595 },
    ]);
    expect(blob.type).toBe('application/pdf');
    const doc = await PDFDocument.load(new Uint8Array(await blob.arrayBuffer()), { updateMetadata: false });
    expect(doc.getPageCount()).toBe(2);
    expect(doc.getPage(0).getSize()).toEqual({ width: 595, height: 842 });
    expect(doc.getPage(1).getSize()).toEqual({ width: 842, height: 595 });
    expect(doc.getTitle()).toBeUndefined();
    expect(doc.getAuthor()).toBeUndefined();
    expect(doc.getSubject()).toBeUndefined();
    expect(doc.getKeywords()).toBeUndefined();
    expect(doc.getCreationDate()).toBeUndefined();
    expect(doc.getModificationDate()).toBeUndefined();
    expect(doc.getProducer()).toBe('MaskMango');
    expect(doc.getCreator()).toBe('MaskMango');
  });

  it('contains no text operators, annotations or attachments', async () => {
    const blob = await buildPdf([{ jpeg: JPEG, widthPt: 100, heightPt: 100 }]);
    const text = Buffer.from(await blob.arrayBuffer()).toString('latin1');
    expect(text).not.toMatch(/\/EmbeddedFile|\/FontDescriptor|\/BaseFont|\/Subtype \/(?:Link|Widget|Text)|\bBT\b|\/Names|\/Outlines/);
    expect(text).toContain('/Annots [ ]'); // present, but empty
  });
});
