// Text boxes and images on a page: layout, drawing and hit testing.
import type { ImageItem, PageItem, TapeItem, TextItem } from "../model/types";
import { getFile } from "../model/db";
import type { BBox } from "./geometry";
import { drawFormula, formulaBox } from "./formula";

export const TEXT_FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
export const LINE_HEIGHT = 1.3;
export const TEXT_PAD = 4;

let measureCtx: CanvasRenderingContext2D | null = null;
function mctx() {
  if (!measureCtx) measureCtx = document.createElement("canvas").getContext("2d")!;
  return measureCtx;
}

const fontOf = (t: Pick<TextItem, "size" | "bold">) => `${t.bold ? "700 " : ""}${t.size}px ${TEXT_FONT}`;
/** corners of the box behind a text */
export const boxRadius = (t: TextItem) => Math.min(6, t.size * 0.4);

/** Wrap text into lines that fit the box width (measured in points). */
export function wrapText(t: Pick<TextItem, "text" | "size" | "w" | "bold">): string[] {
  const ctx = mctx();
  ctx.font = fontOf(t);
  const maxW = Math.max(10, t.w - TEXT_PAD * 2);
  const out: string[] = [];
  for (const para of t.text.split("\n")) {
    const words = para.split(/(\s+)/);
    let line = "";
    for (const w of words) {
      const next = line + w;
      if (ctx.measureText(next).width <= maxW || !line.trim()) {
        // a single very long word: hard-break it
        if (ctx.measureText(next).width > maxW && !line.trim()) {
          let chunk = "";
          for (const ch of next) {
            if (ctx.measureText(chunk + ch).width > maxW && chunk) {
              out.push(chunk);
              chunk = ch;
            } else chunk += ch;
          }
          line = chunk;
        } else line = next;
      } else {
        out.push(line.trimEnd());
        line = w.trimStart();
      }
    }
    out.push(line);
  }
  return out;
}

/** A small box with one line of text that leads somewhere. */
export function linkBox(text: string, link: string): Omit<TextItem, "id"> {
  const t = { type: "text" as const, x: 0, y: 0, w: 0, text, size: 14, color: "#2353a8", bg: "#dbe9fb", link, align: "center" as const };
  const ctx = mctx();
  ctx.font = fontOf(t);
  return { ...t, w: Math.min(360, Math.ceil(ctx.measureText(text).width) + TEXT_PAD * 2 + 12) };
}

/** Fonts differ a little between devices: a formula never gets wider than its box. */
function formulaIn(t: TextItem) {
  const b = formulaBox(t.text);
  return { b, size: Math.min(t.size, Math.max(1, t.w - TEXT_PAD * 2) / b.w) };
}

/** The box for a formula, as wide as it is. */
export const formulaItem = (t: TextItem): TextItem => ({ ...t, math: true, w: formulaBox(t.text).w * t.size + TEXT_PAD * 2 });

export function textHeight(t: TextItem) {
  if (t.math) {
    const { b, size } = formulaIn(t);
    return (b.up + b.down) * size + TEXT_PAD * 2;
  }
  return wrapText(t).length * t.size * LINE_HEIGHT + TEXT_PAD * 2;
}

/** The box of an item before it is rotated. */
export function itemBox(it: PageItem): BBox {
  if (it.type !== "text") return { x: it.x, y: it.y, w: it.w, h: it.h };
  return { x: it.x, y: it.y, w: it.w, h: textHeight(it) };
}

/** The space an item takes up on the page. */
export function itemBBox(it: PageItem): BBox {
  const b = itemBox(it);
  if (!it.rot) return b;
  const c = Math.abs(Math.cos(it.rot)),
    s = Math.abs(Math.sin(it.rot));
  const w = b.w * c + b.h * s,
    h = b.w * s + b.h * c;
  return { x: b.x + (b.w - w) / 2, y: b.y + (b.h - h) / 2, w, h };
}

/** Draw an item turned around its centre. */
function turned(ctx: CanvasRenderingContext2D, it: PageItem, draw: () => void) {
  if (!it.rot) return draw();
  const b = itemBox(it);
  ctx.save();
  ctx.translate(b.x + b.w / 2, b.y + b.h / 2);
  ctx.rotate(it.rot);
  ctx.translate(-b.x - b.w / 2, -b.y - b.h / 2);
  draw();
  ctx.restore();
}

export function hitItem(it: PageItem, x: number, y: number, slack = 0) {
  const b = itemBox(it);
  if (it.rot) {
    const cx = b.x + b.w / 2,
      cy = b.y + b.h / 2,
      c = Math.cos(it.rot),
      s = Math.sin(it.rot);
    [x, y] = [cx + (x - cx) * c + (y - cy) * s, cy - (x - cx) * s + (y - cy) * c];
  }
  return x >= b.x - slack && x <= b.x + b.w + slack && y >= b.y - slack && y <= b.y + b.h + slack;
}

// ------------------------------------------------------------------ images

const images = new Map<string, HTMLImageElement | "loading" | "error">();
const waiters = new Map<string, Set<() => void>>();

/** Returns the decoded image if ready; otherwise starts loading and calls onReady later. */
export function getImage(fileId: string, onReady?: () => void): HTMLImageElement | null {
  const v = images.get(fileId);
  if (v instanceof HTMLImageElement) return v;
  if (onReady) {
    if (!waiters.has(fileId)) waiters.set(fileId, new Set());
    waiters.get(fileId)!.add(onReady);
  }
  if (!v) {
    images.set(fileId, "loading");
    (async () => {
      try {
        const f = await getFile(fileId);
        if (!f) throw new Error("missing");
        const img = new Image();
        img.src = URL.createObjectURL(f.data);
        await img.decode();
        images.set(fileId, img);
      } catch {
        images.set(fileId, "error");
      }
      waiters.get(fileId)?.forEach((w) => w());
      waiters.delete(fileId);
    })();
  }
  return null;
}

export async function loadImage(fileId: string): Promise<HTMLImageElement | null> {
  const hit = getImage(fileId);
  if (hit) return hit;
  return new Promise((res) => getImage(fileId, () => res(getImage(fileId))));
}

export function drawItems(
  ctx: CanvasRenderingContext2D,
  items: PageItem[] | undefined,
  opts: { exclude?: Set<string>; onImage?: () => void } = {},
) {
  if (!items?.length) return;
  // images at the bottom, typed text above them
  for (const it of items) {
    if (it.type === "image" && !opts.exclude?.has(it.id)) turned(ctx, it, () => drawImageItem(ctx, it, opts.onImage));
  }
  for (const it of items) {
    if (it.type === "text" && !opts.exclude?.has(it.id)) turned(ctx, it, () => drawTextItem(ctx, it));
  }
}

/** Tape lies on top of everything, also the ink. */
export function drawTapes(ctx: CanvasRenderingContext2D, items: PageItem[] | undefined, exclude?: Set<string>) {
  for (const it of items ?? []) if (it.type === "tape" && !exclude?.has(it.id)) turned(ctx, it, () => drawTape(ctx, it));
}

export function drawTape(ctx: CanvasRenderingContext2D, it: Omit<TapeItem, "id" | "type">) {
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(it.x, it.y, it.w, it.h, Math.min(3, it.h / 4));
  if (it.open) {
    ctx.globalAlpha = 0.8;
    ctx.strokeStyle = it.color;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.stroke();
  } else {
    ctx.fillStyle = it.color;
    ctx.fill();
    ctx.clip();
    ctx.strokeStyle = "rgba(255,255,255,0.28)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let x = it.x - it.h; x < it.x + it.w; x += 11) {
      ctx.moveTo(x, it.y + it.h);
      ctx.lineTo(x + it.h, it.y);
    }
    ctx.stroke();
  }
  ctx.restore();
}

function drawImageItem(ctx: CanvasRenderingContext2D, it: ImageItem, onReady?: () => void) {
  const img = getImage(it.fileId, onReady);
  if (img) ctx.drawImage(img, it.x, it.y, it.w, it.h);
  else {
    ctx.save();
    ctx.fillStyle = "rgba(0,0,0,0.06)";
    ctx.fillRect(it.x, it.y, it.w, it.h);
    ctx.restore();
  }
}

export function drawTextItem(ctx: CanvasRenderingContext2D, it: TextItem) {
  if (it.math) {
    const { b, size } = formulaIn(it);
    if (it.bg) {
      ctx.save();
      ctx.fillStyle = it.bg;
      ctx.beginPath();
      ctx.roundRect(it.x, it.y, it.w, textHeight(it), boxRadius(it));
      ctx.fill();
      ctx.restore();
    }
    return drawFormula(ctx, b, it.x + TEXT_PAD, it.y + TEXT_PAD + b.up * size, size, it.color);
  }
  const lines = wrapText(it);
  ctx.save();
  if (it.bg) {
    ctx.fillStyle = it.bg;
    ctx.beginPath();
    ctx.roundRect(it.x, it.y, it.w, lines.length * it.size * LINE_HEIGHT + TEXT_PAD * 2, boxRadius(it));
    ctx.fill();
  }
  ctx.fillStyle = it.color;
  ctx.font = fontOf(it);
  ctx.textBaseline = "top";
  ctx.textAlign = it.align ?? "left";
  const x = it.align === "center" ? it.x + it.w / 2 : it.align === "right" ? it.x + it.w - TEXT_PAD : it.x + TEXT_PAD;
  lines.forEach((l, i) => {
    const line = it.align ? l.trim() : l;
    const y = it.y + TEXT_PAD + i * it.size * LINE_HEIGHT + it.size * 0.1;
    ctx.fillText(line, x, y);
    if (!it.link || !line.trim()) return;
    const w = ctx.measureText(line.trimEnd()).width;
    ctx.fillRect(it.align === "center" ? x - w / 2 : it.align === "right" ? x - w : x, y + it.size * 0.98, w, it.size * 0.06);
  });
  ctx.restore();
}

/** How much higher the page puts a line than a text field of the browser does. */
export function lineShift(t: TextItem) {
  const ctx = mctx();
  ctx.font = fontOf(t);
  ctx.textBaseline = "top";
  const top = ctx.measureText("x").fontBoundingBoxAscent;
  ctx.textBaseline = "alphabetic";
  const m = ctx.measureText("x");
  const { fontBoundingBoxAscent: up, fontBoundingBoxDescent: down } = m;
  // where the letters stand: (line − font) / 2 in a text field, `top` in drawTextItem
  const shift = (t.size * LINE_HEIGHT - up - down) / 2 + up - (t.size * 0.1 + (up - top));
  return Number.isFinite(shift) ? shift : 0;
}

/** Prepare a picked image file: downscale big photos and store as JPEG/PNG. */
export async function prepareImage(file: File): Promise<{ blob: Blob; width: number; height: number; type: string }> {
  const c = await prepareCanvas(file, 2048);
  const type = file.type === "image/png" ? "image/png" : "image/jpeg";
  const blob = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("toBlob"))), type, 0.9));
  return { blob, width: c.width, height: c.height, type };
}

/** The picture the right way up and at most `max` pixels long. */
export async function prepareCanvas(file: Blob, max: number) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * s));
    const h = Math.max(1, Math.round(img.naturalHeight * s));
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d")!;
    const png = file.type === "image/png";
    if (!png) {
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, w, h);
    }
    ctx.drawImage(img, 0, 0, w, h);
    return c;
  } finally {
    URL.revokeObjectURL(url);
  }
}
