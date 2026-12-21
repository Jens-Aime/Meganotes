// Copy and paste of notebook content, across pages and notebooks.
import { useSyncExternalStore } from "react";
import { getFile, saveFile } from "../model/db";
import { uid } from "../model/ids";
import type { PageItem, Stroke } from "../model/types";
import type { BBox } from "../ink/geometry";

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
