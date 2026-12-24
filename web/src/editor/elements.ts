// Reusable drawings: a built-in set for maths and planning plus the person's own.
import { db, saveFile } from "../model/db";
import { uid } from "../model/ids";
import type { PageItem, Point, SavedElement, Stroke } from "../model/types";
import { strokeBBox, unionBBox } from "../ink/geometry";
import { itemBBox } from "../ink/items";
import { ownImages, type Clip } from "./clipboard";

type P = [number, number];

const line = (...pts: P[]): Point[] => {
  const out: Point[] = [];
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1], pts[i]];
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 4));
    for (let k = i > 1 ? 1 : 0; k <= n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n, 0.5]);
  }
  return out;
};
const curve = (cx: number, cy: number, rx: number, ry = rx, from = 0, to = Math.PI * 2): Point[] => {
  const n = Math.max(24, Math.ceil(((rx + ry) * Math.abs(to - from)) / 6));
  return Array.from({ length: n + 1 }, (_, k) => {
    const a = from + ((to - from) * k) / n;
    return [cx + rx * Math.cos(a), cy + ry * Math.sin(a), 0.5] as Point;
  });
};
const arrow = (a: P, b: P, head = 7): Point[][] => {
  const t = Math.atan2(b[1] - a[1], b[0] - a[0]);
  const side = (d: number): P => [b[0] - head * Math.cos(t + d), b[1] - head * Math.sin(t + d)];
  return [line(a, b), line(side(0.45), b, side(-0.45))];
};
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

interface Preset {
  name: string;
  lines?: Point[][];
  thin?: Point[][];
  dashed?: Point[][];
  /** sticky note in this colour */
  note?: string;
}

const G = 14.17; // 5 mm, fits squared paper

export const PRESETS: Preset[] = [
  {
    name: "Achsenkreuz",
    lines: [...arrow([0, 6 * G], [12.6 * G, 6 * G]), ...arrow([6 * G, 12 * G], [6 * G, -0.6 * G])],
    thin: range(1, 11).flatMap((i) => (i === 6 ? [] : [line([i * G, 6 * G - 3], [i * G, 6 * G + 3]), line([6 * G - 3, i * G], [6 * G + 3, i * G])])),
  },
  { name: "Erster Quadrant", lines: [...arrow([0, 8 * G], [10 * G, 8 * G]), ...arrow([G, 9 * G], [G, 0])], thin: range(2, 9).flatMap((i) => [line([i * G, 8 * G - 3], [i * G, 8 * G + 3]), ...(i < 9 ? [line([G - 3, (9 - i) * G], [G + 3, (9 - i) * G])] : [])]) },
  { name: "Zahlenstrahl", lines: arrow([0, 0], [16 * G, 0]), thin: range(1, 15).map((i) => line([i * G, -5], [i * G, 5])) },
  { name: "Einheitskreis", lines: [curve(0, 0, 5 * G)], thin: [...arrow([-6 * G, 0], [6 * G, 0], 5), ...arrow([0, 6 * G], [0, -6 * G], 5)] },
  { name: "Pfeil", lines: arrow([0, 0], [6 * G, 0], 9) },
  { name: "Doppelpfeil", lines: [...arrow([0, 0], [6 * G, 0], 9), arrow([6 * G, 0], [0, 0], 9)[1]] },
  { name: "Dreieck mit rechtem Winkel", lines: [line([0, 0], [0, 6 * G], [8 * G, 6 * G], [0, 0])], thin: [line([0, 5.2 * G], [0.8 * G, 5.2 * G], [0.8 * G, 6 * G])] },
  { name: "Rechteck", lines: [line([0, 0], [8 * G, 0], [8 * G, 5 * G], [0, 5 * G], [0, 0])] },
  { name: "Kreis", lines: [curve(0, 0, 3 * G)] },
  {
    name: "Würfel",
    lines: [
      line([0, 2 * G], [5 * G, 2 * G], [5 * G, 7 * G], [0, 7 * G], [0, 2 * G]),
      line([0, 2 * G], [2 * G, 0], [7 * G, 0], [5 * G, 2 * G]),
      line([7 * G, 0], [7 * G, 5 * G], [5 * G, 7 * G]),
    ],
    dashed: [line([0, 7 * G], [2 * G, 5 * G]), line([2 * G, 5 * G], [7 * G, 5 * G]), line([2 * G, 5 * G], [2 * G, 0])],
  },
  { name: "Zylinder", lines: [curve(3 * G, G, 3 * G, G), line([0, G], [0, 7 * G]), line([6 * G, G], [6 * G, 7 * G]), curve(3 * G, 7 * G, 3 * G, G, 0, Math.PI)], dashed: [curve(3 * G, 7 * G, 3 * G, G, Math.PI, Math.PI * 2)] },
  { name: "Geschweifte Klammer", lines: [[...curve(8, 8, 8, 8, -Math.PI / 2, -Math.PI), ...line([0, 8], [0, 3 * G]), ...curve(-8, 3 * G, 8, 8, 0, Math.PI / 2), ...curve(-8, 3 * G + 16, 8, 8, -Math.PI / 2, 0), ...line([0, 3 * G + 16], [0, 6 * G + 8]), ...curve(8, 6 * G + 8, 8, 8, Math.PI, Math.PI / 2)]] },
  { name: "Tabelle", lines: [...range(0, 4).map((r) => line([0, r * 2 * G], [12 * G, r * 2 * G])), ...range(0, 3).map((c) => line([c * 4 * G, 0], [c * 4 * G, 8 * G]))] },
  { name: "Checkliste", lines: range(0, 4).map((r) => line([0, r * 2 * G], [G, r * 2 * G], [G, r * 2 * G + G], [0, r * 2 * G + G], [0, r * 2 * G])), thin: range(0, 4).map((r) => line([1.8 * G, r * 2 * G + G], [12 * G, r * 2 * G + G])) },
  { name: "Stern", lines: [line(...range(0, 5).map((i): P => [24 * Math.sin((i * 4 * Math.PI) / 5), -24 * Math.cos((i * 4 * Math.PI) / 5)]))] },
  { name: "Sprechblase", lines: [[...curve(5 * G, 2.5 * G, 5 * G, 2.5 * G, 2.2, 2.2 + Math.PI * 2 - 0.35), ...line([5 * G + 5 * G * Math.cos(1.85), 2.5 * G + 2.5 * G * Math.sin(1.85)], [1.5 * G, 6.5 * G], [5 * G + 5 * G * Math.cos(2.2), 2.5 * G + 2.5 * G * Math.sin(2.2)])]] },
  { name: "Haftnotiz gelb", note: "#fff0a0" },
  { name: "Haftnotiz blau", note: "#cfe6ff" },
  { name: "Haftnotiz rosa", note: "#ffd6e4" },
];

export function presetStrokes(p: Preset, color: string): Stroke[] {
  const make = (points: Point[], size: number, dash?: Stroke["dash"]): Stroke => ({ id: uid(), kind: "pen", pen: "ballpoint", color, size, points, shape: true, ...(dash ? { dash } : {}) });
  return [...(p.lines ?? []).map((l) => make(l, 1.6)), ...(p.thin ?? []).map((l) => make(l, 1)), ...(p.dashed ?? []).map((l) => make(l, 1, "dash"))];
}

export function contentBox(strokes: Stroke[], items: PageItem[]) {
  return unionBBox([...strokes.map(strokeBBox), ...items.map(itemBBox)]) ?? { x: 0, y: 0, w: 1, h: 1 };
}

async function stickyNote(color: string): Promise<PageItem> {
  const c = document.createElement("canvas");
  c.width = c.height = 480;
  const x = c.getContext("2d")!;
  x.shadowColor = "rgba(0,0,0,0.28)";
  x.shadowBlur = 16;
  x.shadowOffsetY = 7;
  x.fillStyle = color;
  x.fillRect(20, 14, 440, 440);
  x.shadowColor = "transparent";
  x.fillStyle = "rgba(0,0,0,0.045)";
  x.fillRect(20, 14, 440, 62);
  const blob = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("toBlob"))), "image/png"));
  const fileId = uid();
  await saveFile({ id: fileId, name: "Haftnotiz.png", type: "image/png", data: blob });
  return { id: uid(), type: "image", x: 0, y: 0, w: 170, h: 170, fileId };
}

export async function presetClip(p: Preset, color: string): Promise<Clip> {
  const strokes = presetStrokes(p, color);
  const items = p.note ? [await stickyNote(p.note)] : [];
  return { strokes, items, bbox: contentBox(strokes, items) };
}

export async function listElements(): Promise<SavedElement[]> {
  return (await (await db()).getAll("elements")).filter((e) => !e.sheet && !e.place).sort((a, b) => b.createdAt - a.createdAt);
}

export async function saveElement(name: string, clip: Clip) {
  const own = await ownImages(clip); // survives deleting the notebook it comes from
  await (await db()).put("elements", { id: uid(), name, createdAt: Date.now(), ...own });
}

export async function deleteElement(e: SavedElement) {
  const tx = (await db()).transaction(["elements", "files"], "readwrite");
  for (const it of e.items) if (it.type === "image") void tx.objectStore("files").delete(it.fileId);
  void tx.objectStore("elements").delete(e.id);
  await tx.done;
}
