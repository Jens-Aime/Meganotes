// The person's own templates. Each is a PDF of one page, whatever it was made of: a PDF, a
// picture or a page of a notebook. So it stays sharp, cannot be rubbed out, and everything
// that can handle a PDF page can handle it.
import { db, getFile } from "./db";
import { uid } from "./ids";
import type { OwnPaper, Page, PdfBackground, SavedElement, StoredFile } from "./types";

const MOST = 24;

export async function listPapers(): Promise<OwnPaper[]> {
  const own = (await (await db()).getAll("elements")).filter((e): e is OwnPaper => !!e.sheet);
  return own.sort((a, b) => b.createdAt - a.createdAt || a.name.localeCompare(b.name, "de", { numeric: true }));
}

/** Every page of the PDF becomes a template. */
async function savePapers(name: string, bytes: ArrayBuffer | Uint8Array) {
  const { PDFDocument } = await import("pdf-lib");
  const { importPdf } = await import("../pdf/pdf");
  const { pages } = await importPdf(new File([bytes as BlobPart], name)); // says what is wrong with the file, knows the visible size
  const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const all = pages.slice(0, MOST);
  const made: { paper: OwnPaper; file: StoredFile }[] = [];
  const createdAt = Date.now(); // the same for all, so they stay in order
  for (const [i, p] of all.entries()) {
    const one = await PDFDocument.create();
    one.addPage((await one.copyPages(src, [i]))[0]);
    const file: StoredFile = { id: uid(), name, type: "application/pdf", data: new Blob([(await one.save()) as BlobPart], { type: "application/pdf" }) };
    const sheet = { fileId: file.id, width: p.width, height: p.height };
    made.push({ file, paper: { id: uid(), name: all.length > 1 ? `${name} ${i + 1}` : name, createdAt, strokes: [], items: [], bbox: { x: 0, y: 0, w: p.width, h: p.height }, sheet } });
  }
  const tx = (await db()).transaction(["elements", "files"], "readwrite");
  for (const m of made) {
    void tx.objectStore("files").put(m.file);
    void tx.objectStore("elements").put(m.paper);
  }
  await tx.done;
  return made.map((m) => m.paper);
}

export async function paperFromFile(file: File) {
  const name = file.name.replace(/\.[^.]+$/, "").slice(0, 60) || "Vorlage";
  if (!file.type.startsWith("image/")) return savePapers(name, await file.arrayBuffer());
  const [{ prepareCanvas }, { imagesPdf }] = await Promise.all([import("../ink/items"), import("../pdf/images")]);
  const c = await prepareCanvas(file, 2400);
  const ctx = c.getContext("2d")!;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = "destination-over"; // JPEG would show black where nothing is
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  const jpg = await new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("Das Bild ist nicht lesbar."))), "image/jpeg", 0.92));
  return savePapers(name, await imagesPdf([jpg]));
}

export async function paperFromPage(name: string, page: Page) {
  const { exportPdf } = await import("../pdf/export");
  const plain = { ...page, marks: [], bookmark: undefined };
  const nb = { id: "", title: name, cover: "", pageIds: [page.id], createdAt: 0, updatedAt: 0 };
  return savePapers(name, await exportPdf(nb, [plain]));
}

/** A copy of the template for one notebook: deleting either never touches the other. */
export async function copyPaper(p: OwnPaper): Promise<{ file: StoredFile; pdf: PdfBackground }> {
  const f = await getFile(p.sheet.fileId);
  if (!f) throw new Error("Die Vorlage ist noch nicht auf diesem Gerät.");
  const id = uid();
  return { file: { ...f, id }, pdf: { fileId: id, pageIndex: 0, repeat: true } };
}

export async function deletePaper(p: SavedElement) {
  const tx = (await db()).transaction(["elements", "files", "texts"], "readwrite");
  if (p.sheet) {
    void tx.objectStore("files").delete(p.sheet.fileId);
    void tx.objectStore("texts").delete(p.sheet.fileId);
  }
  void tx.objectStore("elements").delete(p.id);
  await tx.done;
}
