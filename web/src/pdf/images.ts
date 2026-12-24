import { PDFDocument } from "pdf-lib";

const LONG = 841.89; // A4

/** One page per picture (JPEG), as big as the picture's shape on A4. */
export async function imagesPdf(images: Blob[]): Promise<Uint8Array<ArrayBuffer>> {
  const pdf = await PDFDocument.create();
  for (const b of images) {
    const img = await pdf.embedJpg(await b.arrayBuffer());
    // nothing longer than two pages, a till receipt stays readable
    const s = Math.min(LONG / Math.max(img.width, img.height), 595.28 / Math.min(img.width, img.height));
    const page = pdf.addPage([Math.max(40, img.width * s), Math.max(40, img.height * s)]);
    page.drawImage(img, { x: 0, y: 0, width: page.getWidth(), height: page.getHeight() });
  }
  return (await pdf.save()) as Uint8Array<ArrayBuffer>;
}
