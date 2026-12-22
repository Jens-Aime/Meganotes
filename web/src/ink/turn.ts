import type { Page } from "../model/types";
import { itemBox } from "./items";

/** A page of a PDF, a quarter turn clockwise with everything on it. */
export function turnPage(p: Page): Page {
  const H = p.height;
  return {
    ...p,
    width: p.height,
    height: p.width,
    ...(p.pdf ? { pdf: { ...p.pdf, turn: ((p.pdf.turn ?? 0) + 90) % 360 } } : {}),
    strokes: p.strokes.map((s) => ({ ...s, points: s.points.map(([x, y, w]): [number, number, number] => [H - y, x, w]) })),
    items: (p.items ?? []).map((it) => {
      // around its own centre, and the centre around the page's
      const b = itemBox(it);
      const rot = (it.rot ?? 0) + Math.PI / 2;
      return { ...it, x: H - (b.y + b.h / 2) - b.w / 2, y: b.x + b.w / 2 - b.h / 2, rot: rot > Math.PI ? rot - 2 * Math.PI : rot };
    }),
    marks: (p.marks ?? []).map((m) => ({ ...m, x: 1 - m.y - m.h, y: m.x, w: m.h, h: m.w })),
    updatedAt: Date.now(),
  };
}
