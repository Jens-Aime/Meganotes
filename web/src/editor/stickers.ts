// Our own stickers, drawn from a few shapes in a 100 × 100 field. They become pictures on the
// page, with the white rim of a real sticker.
import { saveFile } from "../model/db";
import { uid } from "../model/ids";
import type { Clip } from "./clipboard";

interface Shape {
  d: string;
  fill?: string;
  stroke?: string;
  w?: number;
}
export interface Sticker {
  name: string;
  shapes?: Shape[];
  /** a label instead of a drawing */
  text?: string;
  color?: string;
}

const INK = "#3a2f3f";
const n = (v: number) => v.toFixed(2);
const oval = (x: number, y: number, rx: number, ry = rx) => `M${n(x - rx)} ${n(y)}a${rx} ${ry} 0 1 0 ${n(2 * rx)} 0a${rx} ${ry} 0 1 0 ${n(-2 * rx)} 0Z`;
/** filled, with corners as round as `w` */
const soft = (d: string, fill: string, w = 0): Shape => (w ? { d, fill, stroke: fill, w } : { d, fill });
const pen = (d: string, w = 3, stroke = INK): Shape => ({ d, stroke, w });

type Mood = "happy" | "glad" | "wow" | "sleepy";
const face = (x: number, y: number, s = 1, mood: Mood = "happy"): Shape[] => {
  const e = 9 * s;
  const arc = (cx: number, up: number) => `M${n(cx - 4 * s)} ${n(y)}q${n(4 * s)} ${n(up * s)} ${n(8 * s)} 0`;
  const eyes = mood === "glad" ? [pen(arc(x - e, -6) + arc(x + e, -6), 2.6 * s)] : mood === "sleepy" ? [pen(arc(x - e, 5) + arc(x + e, 5), 2.6 * s)] : [soft(oval(x - e, y, 2.9 * s, 3.5 * s) + oval(x + e, y, 2.9 * s, 3.5 * s), INK), soft(oval(x - e + 1, y - 1.3 * s, 1.1 * s) + oval(x + e + 1, y - 1.3 * s, 1.1 * s), "#fff")];
  const mouth = mood === "wow" ? soft(oval(x, y + 9 * s, 3 * s, 3.8 * s), INK) : pen(`M${n(x - 4.5 * s)} ${n(y + 6 * s)}q${n(4.5 * s)} ${n(5.5 * s)} ${n(9 * s)} 0`, 2.6 * s);
  return [soft(oval(x - e * 1.75, y + 5.5 * s, 3.6 * s, 2.4 * s) + oval(x + e * 1.75, y + 5.5 * s, 3.6 * s, 2.4 * s), "rgba(255,90,110,0.38)"), ...eyes, mouth];
};
const star = (cx: number, cy: number, r: number, inner = 0.52, points = 5) =>
  `M${Array.from({ length: points * 2 }, (_, i) => {
    const a = (i * Math.PI) / points - Math.PI / 2;
    const l = i % 2 ? r * inner : r;
    return `${n(cx + l * Math.cos(a))} ${n(cy + l * Math.sin(a))}`;
  }).join("L")}Z`;
const heart = (x: number, y: number, s: number) => `M${n(x)} ${n(y + 30 * s)}C${n(x - 50 * s)} ${n(y - 2 * s)} ${n(x - 28 * s)} ${n(y - 38 * s)} ${n(x)} ${n(y - 14 * s)}C${n(x + 28 * s)} ${n(y - 38 * s)} ${n(x + 50 * s)} ${n(y - 2 * s)} ${n(x)} ${n(y + 30 * s)}Z`;
const petals = (cx: number, cy: number, r: number, size: number, count: number, turn = 0) => Array.from({ length: count }, (_, i) => oval(cx + r * Math.cos(turn + (i * 2 * Math.PI) / count), cy + r * Math.sin(turn + (i * 2 * Math.PI) / count), size)).join("");

export const STICKERS: Sticker[] = [
  { name: "Stern", shapes: [soft(star(50, 53, 38), "#ffc83d", 12), ...face(50, 52, 0.95)] },
  { name: "Herz", shapes: [soft(heart(50, 53, 1.12), "#ff6b81", 4), ...face(50, 47, 0.95, "glad")] },
  { name: "Sonne", shapes: [pen(Array.from({ length: 10 }, (_, i) => `M${n(50 + 33 * Math.cos((i * Math.PI) / 5))} ${n(50 + 33 * Math.sin((i * Math.PI) / 5))}L${n(50 + 41 * Math.cos((i * Math.PI) / 5))} ${n(50 + 41 * Math.sin((i * Math.PI) / 5))}`).join(""), 7, "#ff9f2e"), soft(oval(50, 50, 26), "#ffcf45"), ...face(50, 48)] },
  { name: "Mond", shapes: [soft("M62 12A40 40 0 1 0 88 62A33 33 0 0 1 62 12Z", "#8d7be8", 3), ...face(37, 56, 0.8, "sleepy"), soft(star(76, 32, 9), "#ffd766", 3)] },
  { name: "Wolke", shapes: [soft(oval(32, 58, 20) + oval(68, 58, 20) + oval(50, 44, 24), "#9ed4f7"), soft("M32 50H68V78H32Z", "#9ed4f7"), ...face(50, 54)] },
  { name: "Regenbogen", shapes: [pen("M14 72A36 36 0 0 1 86 72", 8, "#ff6b6b"), pen("M22 72A28 28 0 0 1 78 72", 8, "#ffc145"), pen("M30 72A20 20 0 0 1 70 72", 8, "#5ec98a"), pen("M38 72A12 12 0 0 1 62 72", 8, "#5aa9f5"), soft(oval(18, 74, 10) + oval(30, 76, 9) + oval(82, 74, 10) + oval(70, 76, 9), "#e3f1ff")] },
  { name: "Katze", shapes: [soft("M22 46L22 16L44 30Z", "#f3a45c", 6), soft("M78 46L78 16L56 30Z", "#f3a45c", 6), soft("M27 34L27 24L36 30Z", "#ffd3c2", 3), soft("M73 34L73 24L64 30Z", "#ffd3c2", 3), soft(oval(50, 56, 34, 30), "#f3a45c"), pen("M50 27V35M41 29V34M59 29V34", 3.4, "#d6803a"), ...face(50, 55, 1.1), pen("M12 54L24 57M12 65L24 63M88 54L76 57M88 65L76 63", 2.2)] },
  { name: "Hund", shapes: [soft(oval(50, 54, 31, 31), "#e9c79b"), soft("M25 28C8 30 8 58 17 66C26 66 28 44 34 32Z", "#a56f43", 3), soft("M75 28C92 30 92 58 83 66C74 66 72 44 66 32Z", "#a56f43", 3), soft(oval(50, 66, 14, 11), "#fff6ea"), soft(oval(38, 50, 3.4, 4) + oval(62, 50, 3.4, 4) + oval(50, 60, 5, 3.6), INK), pen("M50 63V67M44 69Q47 72 50 68Q53 72 56 69", 2.4)] },
  { name: "Eule", shapes: [soft("M24 34L22 14L40 24H60L78 14L76 34Q84 86 50 86Q16 86 24 34Z", "#7f6bd1", 5), soft(oval(50, 68, 17, 16), "#c9bdf4"), soft(oval(37, 42, 13) + oval(63, 42, 13), "#fff"), soft(oval(38.5, 43, 5.5) + oval(61.5, 43, 5.5), INK), soft(oval(40, 41, 1.8) + oval(63, 41, 1.8), "#fff"), soft("M45 52H55L50 60Z", "#ffb13d", 3)] },
  { name: "Blume", shapes: [pen("M50 52V92", 5, "#4fae6d"), soft("M50 82Q34 82 32 68Q48 66 50 82ZM50 78Q64 78 68 64Q52 62 50 78Z", "#4fae6d", 2), soft(petals(50, 38, 18, 13, 6), "#ff8fb5"), soft(oval(50, 38, 15), "#ffd35c"), ...face(50, 36, 0.68)] },
  { name: "Kleeblatt", shapes: [pen("M50 52Q54 76 64 90", 5, "#3f9c5c"), ...[0, 90, 180, 270].map((a): Shape => {
    const r = (a * Math.PI) / 180;
    return soft(petals(50 + 19 * Math.cos(r + Math.PI / 4), 42 + 19 * Math.sin(r + Math.PI / 4), 7.5, 11, 3, r + Math.PI / 4 + Math.PI), "#53bf77", 2);
  }), ...face(50, 40, 0.8)] },
  { name: "Kaktus", shapes: [pen("M50 74V30M50 58H30V44M50 50H70V36", 17, "#58b87a"), soft("M28 70H72L67 92H33Z", "#e58a5a", 5), soft(petals(50, 18, 5, 4.5, 5), "#ff8fb5"), ...face(50, 38, 0.52)] },
  { name: "Idee", shapes: [soft("M50 12C30 12 20 28 24 43C27 54 36 57 37 68H63C64 57 73 54 76 43C80 28 70 12 50 12Z", "#ffd84d", 4), soft("M39 74H61V84H39Z", "#a9b2bf", 5), pen("M40 79H60", 2.4, "#7f8a99"), ...face(50, 41)] },
  { name: "Pokal", shapes: [pen("M28 26H14Q14 48 32 50M72 26H86Q86 48 68 50", 6, "#e8a419"), soft("M26 16H74Q76 60 50 62Q24 60 26 16Z", "#ffc83d", 4), soft("M46 60H54V76H46Z", "#e8a419", 2), soft("M32 78H68V88H32Z", "#8a5a3c", 5), ...face(50, 34, 0.9, "glad")] },
  { name: "Rakete", shapes: [soft("M40 74L50 94L60 74Z", "#ff9f2e", 5), soft("M34 52L20 72L36 72ZM66 52L80 72L64 72Z", "#ff6b6b", 5), soft("M50 8Q74 32 66 74H34Q26 32 50 8Z", "#e8eef6", 4), soft("M50 8Q61 18 66 32H34Q39 18 50 8Z", "#ff6b6b", 3), soft(oval(50, 50, 12), "#5aa9f5"), ...face(50, 48, 0.55)] },
  { name: "Buch", shapes: [soft("M14 26Q34 18 50 28Q66 18 86 26V78Q66 70 50 80Q34 70 14 78Z", "#5aa9f5", 6), soft("M20 28Q36 22 49 31V74Q36 66 20 71ZM80 28Q64 22 51 31V74Q64 66 80 71Z", "#fff"), pen("M27 38Q35 36 42 40M27 48Q35 46 42 50M27 58Q35 56 42 60M58 40Q65 36 73 38M58 50Q65 46 73 48M58 60Q65 56 73 58", 2.6, "#b9c7da")] },
  { name: "Stift", shapes: [soft("M24 60L62 22L78 38L40 76Z", "#ffc83d", 3), soft("M62 22L70 14Q74 10 78 14L86 22Q90 26 86 30L78 38Z", "#ff8fb5", 3), soft("M24 60L40 76L16 84Z", "#ffe6c4", 3), soft("M19 75L25 81L14 86Z", INK, 2), pen("M33 67L70 30", 2.6, "#e0a51d")] },
  { name: "Haken", shapes: [soft(oval(50, 50, 38), "#4cc38a"), pen("M32 52L45 65L69 38", 10, "#fff")] },
  { name: "Achtung", shapes: [soft("M50 18L84 78H16Z", "#ffb52e", 14), pen("M50 38V56", 9), soft(oval(50, 70, 5), INK)] },
  { name: "Frage", shapes: [soft(oval(50, 50, 38), "#5aa9f5"), pen("M38 40Q38 27 50 27Q63 27 62 39Q61 47 50 51V57", 8, "#fff"), soft(oval(50, 70, 5), "#fff")] },
  { name: "Blitz", shapes: [soft("M56 8L24 54H46L40 92L76 42H54Z", "#ffc83d", 8), ...face(50, 46, 0.62, "wow")] },
  { name: "Kaffee", shapes: [pen("M70 46H80Q86 46 84 56Q82 66 68 66", 6, "#e58a5a"), soft("M22 38H72V66Q72 84 54 84H40Q22 84 22 66Z", "#ff9d76", 5), ...face(47, 58, 0.95, "sleepy"), pen("M36 28Q32 22 36 16M48 28Q44 22 48 16M60 28Q56 22 60 16", 3.4, "#c9b8ae")] },
  { name: "Hausaufgabe", text: "Hausaufgabe", color: "#5a7df5" },
  { name: "Wichtig", text: "Wichtig!", color: "#f2545b" },
  { name: "Merke", text: "Merke", color: "#e8980c" },
  { name: "Klausur", text: "Klausur", color: "#8d5bd6" },
  { name: "Super", text: "Super!", color: "#2fa871" },
  { name: "Definition", text: "Definition", color: "#1f93b8" },
  { name: "Beispiel", text: "Beispiel", color: "#d9568f" },
  { name: "Nochmal ansehen", text: "Nochmal ansehen", color: "#6b7280" },
];

const FONT = `700 34px ui-rounded, "SF Pro Rounded", system-ui, sans-serif`;
let measure: CanvasRenderingContext2D | null = null;
/** Size in the units of the drawing, with room for rim and shadow. */
export function stickerSize(s: Sticker) {
  if (!s.text) return { w: 116, h: 116 };
  measure ??= document.createElement("canvas").getContext("2d")!;
  measure.font = FONT;
  return { w: Math.ceil(measure.measureText(s.text).width) + 60, h: 76 };
}

/** Draws the sticker into the top left corner, `k` pixels per unit. */
export function drawSticker(ctx: CanvasRenderingContext2D, s: Sticker, k: number) {
  const { w, h } = stickerSize(s);
  ctx.save();
  ctx.setTransform(k, 0, 0, k, 0, 0);
  ctx.lineJoin = ctx.lineCap = "round";
  const shadow = (on: boolean) => {
    ctx.shadowColor = on ? "rgba(20,20,40,0.3)" : "transparent";
    ctx.shadowBlur = on ? 3 * k : 0;
    ctx.shadowOffsetY = on ? 1.2 * k : 0;
  };
  if (s.text) {
    const pill = (m: number) => {
      ctx.beginPath();
      ctx.roundRect(m, m, w - 2 * m, h - 2 * m, (h - 2 * m) / 2);
      ctx.fill();
    };
    shadow(true);
    ctx.fillStyle = "#fff";
    pill(5);
    shadow(false);
    ctx.fillStyle = s.color!;
    pill(9);
    ctx.fillStyle = "#fff";
    ctx.font = FONT;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(s.text, w / 2, h / 2 + 2);
  } else {
    const paths = s.shapes!.map((x) => ({ ...x, p: new Path2D(x.d) }));
    ctx.translate(8, 8);
    // the rim: everything once more in white and thicker; the shadow only under the whole
    const rim = document.createElement("canvas");
    rim.width = ctx.canvas.width;
    rim.height = ctx.canvas.height;
    const r = rim.getContext("2d")!;
    r.setTransform(ctx.getTransform());
    r.lineJoin = r.lineCap = "round";
    r.strokeStyle = r.fillStyle = "#fff";
    for (const x of paths) {
      r.lineWidth = (x.w ?? 0) + 9;
      r.stroke(x.p);
      if (x.fill) r.fill(x.p);
    }
    shadow(true);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(rim, 0, 0);
    shadow(false);
    ctx.setTransform(r.getTransform());
    for (const x of paths) {
      if (x.fill) {
        ctx.fillStyle = x.fill;
        ctx.fill(x.p);
      }
      if (x.stroke) {
        ctx.strokeStyle = x.stroke;
        ctx.lineWidth = x.w!;
        ctx.stroke(x.p);
      }
    }
  }
  ctx.restore();
}

export async function stickerClip(s: Sticker): Promise<Clip> {
  const { w, h } = stickerSize(s);
  const k = 4;
  const c = document.createElement("canvas");
  c.width = w * k;
  c.height = h * k;
  drawSticker(c.getContext("2d")!, s, k);
  const data = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("toBlob"))), "image/png"));
  const fileId = uid();
  await saveFile({ id: fileId, name: `${s.name}.png`, type: "image/png", data });
  const scale = s.text ? 0.55 : 0.75;
  const box = { x: 0, y: 0, w: w * scale, h: h * scale };
  return { strokes: [], items: [{ id: uid(), type: "image", ...box, fileId }], bbox: box };
}
