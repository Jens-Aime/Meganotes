import { PDFDocument, rgb, BlendMode, type PDFPage } from "pdf-lib";
import { getFile } from "../model/db";
import type { Notebook, Page } from "../model/types";
import { HIGHLIGHT_ALPHA, isDark, strokeSvg, templateShapes } from "../ink/render";

function parseColor(c: string): { color: ReturnType<typeof rgb>; alpha: number } {
  let m = /^#([0-9a-f]{6})$/i.exec(c);
  if (m) {
    const n = parseInt(m[1], 16);
    return { color: rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255), alpha: 1 };
  }
  m = /^rgba?\(([^)]+)\)$/i.exec(c);
  if (m) {
    const [r, g, b, a] = m[1].split(",").map((s) => parseFloat(s));
    return { color: rgb(r / 255, g / 255, b / 255), alpha: Number.isFinite(a) ? a : 1 };
  }
  return { color: rgb(0, 0, 0), alpha: 1 };
}

function drawInk(out: PDFPage, page: Page) {
  const h = out.getHeight();
  const hl = page.strokes.filter((s) => s.kind === "highlighter");
  const pens = page.strokes.filter((s) => s.kind === "pen");
  for (const s of hl) {
    const { color } = parseColor(s.color);
    out.drawSvgPath(strokeSvg(s), { x: 0, y: h, color, opacity: HIGHLIGHT_ALPHA, blendMode: BlendMode.Multiply, borderWidth: 0 });
  }
  for (const s of pens) {
    const { color, alpha } = parseColor(s.color);
    out.drawSvgPath(strokeSvg(s), { x: 0, y: h, color, opacity: alpha, borderWidth: 0 });
  }
}

export async function exportPdf(nb: Notebook, pages: Page[]): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  out.setTitle(nb.title);
  out.setCreator("Meganotes");
  const sources = new Map<string, PDFDocument>();

  for (const page of pages) {
    let target: PDFPage;
    if (page.pdf) {
      let src = sources.get(page.pdf.fileId);
      if (!src) {
        const f = await getFile(page.pdf.fileId);
        if (!f) continue;
        src = await PDFDocument.load(await f.data.arrayBuffer(), { ignoreEncryption: true });
        sources.set(page.pdf.fileId, src);
      }
      const [copied] = await out.copyPages(src, [page.pdf.pageIndex]);
      target = out.addPage(copied);
    } else {
      target = out.addPage([page.width, page.height]);
      const paper = parseColor(page.paper);
      target.drawRectangle({ x: 0, y: 0, width: page.width, height: page.height, color: paper.color });
      const { lines, dots } = templateShapes(page.template, page.width, page.height, isDark(page.paper));
      for (const l of lines) {
        const c = parseColor(l.color);
        target.drawLine({
          start: { x: l.x1, y: page.height - l.y1 },
          end: { x: l.x2, y: page.height - l.y2 },
          thickness: l.width,
          color: c.color,
          opacity: c.alpha,
        });
      }
      for (const d of dots) {
        const c = parseColor(d.color);
        target.drawCircle({ x: d.x, y: page.height - d.y, size: d.r, color: c.color, opacity: c.alpha });
      }
    }
    drawInk(target, page);
  }
  return out.save();
}

export function downloadBytes(bytes: Uint8Array, name: string, type = "application/pdf") {
  const blob = new Blob([bytes as BlobPart], { type });
  const file = new File([blob], name, { type });
  // iPad: the share sheet is the most natural way to save/send a file
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  if (nav.canShare?.({ files: [file] })) {
    nav.share({ files: [file], title: name }).catch(() => fallback());
    return;
  }
  fallback();
  function fallback() {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
}
