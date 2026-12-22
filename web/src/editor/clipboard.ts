// Copy and paste of notebook content, across pages and notebooks.
import { useSyncExternalStore } from "react";
import { getFile, saveFile } from "../model/db";
import { uid } from "../model/ids";
import type { PageItem, Stroke } from "../model/types";
import type { BBox } from "../ink/geometry";
import { drawItems, drawTapes, loadImage } from "../ink/items";
import { drawStrokes } from "../ink/render";

export interface Clip {
  strokes: Stroke[];
  items: PageItem[];
  bbox: BBox;
}

let clip: Clip | null = null;
const listeners = new Set<() => void>();

export function setClip(c: Clip | null) {
  clip = c;
  listeners.forEach((l) => l());
}

export function useClip() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => clip,
  );
}

/** Pasted images get their own copy, so deleting one notebook never empties another. */
export async function ownImages(c: Clip): Promise<Clip> {
  const items = await Promise.all(
    c.items.map(async (it) => {
      if (it.type !== "image") return it;
      const f = await getFile(it.fileId);
      if (!f) return it;
      const id = uid();
      await saveFile({ ...f, id });
      return { ...it, fileId: id };
    }),
  );
  return { ...c, items };
}

// ---------------------------------------------------------------- other apps

export interface Outside {
  image?: File;
  text?: string;
}
/** What the last copy left in the clipboard of the device, to recognise it when pasting. */
let left: { width?: number; height?: number; text?: string; failed?: number; writing?: boolean } | null = null;

/** Copies for other apps, too: a typed text as text, everything else as a picture. Has to be called from a tap. */
export function copyOutside(c: Clip) {
  const [only] = c.items;
  if (c.items.length === 1 && !c.strokes.length && only.type === "text" && !only.math) {
    return written({ text: only.text }, () => navigator.clipboard.writeText(only.text));
  }
  const pad = 10;
  const scale = Math.min(3, 3000 / Math.max(c.bbox.w + pad * 2, c.bbox.h + pad * 2));
  const width = Math.max(1, Math.round((c.bbox.w + pad * 2) * scale)),
    height = Math.max(1, Math.round((c.bbox.h + pad * 2) * scale));
  const draw = async () => {
    await Promise.all(c.items.map((i) => (i.type === "image" ? loadImage(i.fileId) : null)));
    const k = document.createElement("canvas");
    k.width = width;
    k.height = height;
    const ctx = k.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, width, height);
    ctx.setTransform(scale, 0, 0, scale, (pad - c.bbox.x) * scale, (pad - c.bbox.y) * scale);
    drawItems(ctx, c.items);
    drawStrokes(ctx, c.strokes);
    drawTapes(ctx, c.items);
    return new Promise<Blob>((ok, no) => k.toBlob((b) => (b ? ok(b) : no(new Error("toBlob"))), "image/png"));
  };
  written({ width, height }, () => navigator.clipboard.write([new ClipboardItem({ "image/png": draw() })]));
}
/** Until it is written, the clipboard still holds something older from elsewhere. */
function written(what: NonNullable<typeof left>, write: () => Promise<void>) {
  const mine: NonNullable<typeof left> = { ...what, writing: true };
  left = mine;
  const failed = () => void (left === mine && (left = { failed: Date.now() }));
  try {
    write().then(() => void (mine.writing = false), failed);
  } catch {
    failed();
  }
}

/** Is this what was copied here last? Then the strokes themselves are the better copy. */
export async function isOurs(o: Outside) {
  if (!clip || !left) return false;
  if (left.writing) return true;
  if (left.failed) return Date.now() - left.failed < 60_000 || (!o.image && !o.text);
  if (o.text !== undefined && !o.image) return o.text === left.text;
  if (!o.image || !left.width) return false;
  try {
    const b = await createImageBitmap(o.image);
    const same = b.width === left.width && b.height === left.height;
    b.close();
    return same;
  } catch {
    return false;
  }
}

export function fromTransfer(d: DataTransfer | null): Outside & { files: File[] } {
  const files = [...(d?.files ?? [])];
  return { files, image: files.find((f) => f.type.startsWith("image/")), text: d?.getData("text/plain") || undefined };
}

/** Asks the device; it may want the person's permission. */
export async function readOutside(): Promise<Outside> {
  const out: Outside = {};
  for (const item of await navigator.clipboard.read()) {
    const type = item.types.find((t) => t.startsWith("image/"));
    if (type && !out.image) out.image = new File([await item.getType(type)], "Bild", { type });
    else if (item.types.includes("text/plain") && !out.text) out.text = await (await item.getType("text/plain")).text();
  }
  return out;
}
