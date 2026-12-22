// All page templates. A template only describes lines, dots and a few labels, so
// screen, previews and PDF export draw exactly the same thing.
import { drawCalendar, isCalendar, type Tap } from "./calendar";

const mm = 72 / 25.4;

export interface Line {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  width: number;
}
export interface Dot {
  x: number;
  y: number;
  r: number;
  color: string;
}
export interface Label {
  x: number;
  y: number; // baseline
  text: string;
  size: number;
  color: string;
}
export interface Shapes {
  lines: Line[];
  dots: Dot[];
  labels: Label[];
}

export class Pen {
  lines: Line[] = [];
  dots: Dot[] = [];
  labels: Label[] = [];
  readonly line: string;
  readonly fine: string;
  readonly strong: string;
  readonly margin: string;
  readonly dotColor: string;
  readonly ink: string;
  constructor(
    readonly w: number,
    readonly h: number,
    dark: boolean,
  ) {
    this.line = dark ? "#4a4f57" : "#c8d6e8";
    this.fine = dark ? "#3b3f46" : "#d5dee8";
    this.strong = dark ? "#767c86" : "#9fb3cc";
    this.margin = dark ? "#a05a5a" : "#eca5a5";
    this.dotColor = dark ? "#6a707a" : "#b0bcc9";
    this.ink = dark ? "#a9afb8" : "#7d8ea3";
  }
  hl(y: number, x1 = 0, x2 = this.w, color = this.line, width = 0.6) {
    this.lines.push({ x1, y1: y, x2, y2: y, color, width });
  }
  vl(x: number, y1 = 0, y2 = this.h, color = this.line, width = 0.6) {
    this.lines.push({ x1: x, y1, x2: x, y2, color, width });
  }
  box(x: number, y: number, w: number, h: number, color = this.strong, width = 0.8) {
    this.hl(y, x, x + w, color, width);
    this.hl(y + h, x, x + w, color, width);
    this.vl(x, y, y + h, color, width);
    this.vl(x + w, y, y + h, color, width);
  }
  text(text: string, x: number, y: number, size = 10, color = this.ink) {
    this.labels.push({ text, x, y, size, color });
  }
  /** ruled lines from y1 down to y2 */
  rule(step: number, y1: number, y2: number, x1 = 0, x2 = this.w) {
    for (let y = y1; y <= y2 + 0.01; y += step) this.hl(y, x1, x2);
  }
  /** squares filling a rectangle; returns the exact box the squares cover */
  squares(step: number, x: number, y: number, w: number, h: number, color = this.fine, width = 0.5) {
    const nx = Math.floor(w / step + 0.01),
      ny = Math.floor(h / step + 0.01);
    for (let i = 0; i <= nx; i++) this.vl(x + i * step, y, y + ny * step, color, width);
    for (let i = 0; i <= ny; i++) this.hl(y + i * step, x, x + nx * step, color, width);
    return { x, y, w: nx * step, h: ny * step };
  }
  /** squares over the whole page */
  grid(step: number) {
    for (let x = step; x < this.w - 0.5; x += step) this.vl(x, 0, this.h, this.fine, 0.5);
    for (let y = step; y < this.h - 0.5; y += step) this.hl(y, 0, this.w, this.fine, 0.5);
  }
  points(step: number, r = 0.75) {
    for (let y = step; y < this.h; y += step) for (let x = step; x < this.w; x += step) this.dots.push({ x, y, r, color: this.dotColor });
  }
  /** a titled column of lines with optional check boxes */
  list(title: string, x: number, y: number, w: number, h: number, step = 8 * mm, boxes = false) {
    this.text(title, x, y - 5, 11);
    this.hl(y, x, x + w, this.strong, 0.9);
    for (let yy = y + step; yy <= y + h; yy += step) {
      this.hl(yy, x + (boxes ? 7 * mm : 0), x + w);
      if (boxes) this.box(x + mm, yy - 5 * mm, 4 * mm, 4 * mm, this.strong, 0.7);
    }
  }
  arrow(x1: number, y1: number, x2: number, y2: number, color = this.ink, width = 1.1) {
    this.lines.push({ x1, y1, x2, y2, color, width });
    const t = Math.atan2(y2 - y1, x2 - x1);
    for (const d of [-0.45, 0.45]) this.lines.push({ x1: x2, y1: y2, x2: x2 - 6 * Math.cos(t + d), y2: y2 - 6 * Math.sin(t + d), color, width });
  }
  axes(x: number, y: number, w: number, h: number, step = 5 * mm) {
    const g = this.squares(step, x, y, w, h);
    const cx = x + Math.round(g.w / step / 2) * step,
      cy = y + Math.round(g.h / step / 2) * step;
    const a = 5;
    this.hl(cy, g.x, g.x + g.w, this.ink, 1.1);
    this.vl(cx, g.y, g.y + g.h, this.ink, 1.1);
    for (const s of [-1, 1]) {
      this.lines.push({ x1: g.x + g.w, y1: cy, x2: g.x + g.w - a, y2: cy + (s * a) / 2, color: this.ink, width: 1.1 });
      this.lines.push({ x1: cx, y1: g.y, x2: cx + (s * a) / 2, y2: g.y + a, color: this.ink, width: 1.1 });
    }
    for (let i = x + step * 2 - ((x + step * 2 - cx) % (step * 2)) - step * 2; i < g.x + g.w - 1; i += step * 2)
      if (i > g.x + 1) this.vl(i, cy - 2, cy + 2, this.ink, 0.8);
    for (let i = cy - Math.floor((cy - g.y) / step / 2) * step * 2; i < g.y + g.h - 1; i += step * 2) if (i > g.y + 1) this.hl(i, cx - 2, cx + 2, this.ink, 0.8);
  }
}

export interface Area {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** Three pairs on a page: something new, something familiar, and how far the comparison goes. */
export function linkBlocks(w: number, h: number): { left: Area; right: Area; same: Area; other: Area }[] {
  const gap = 9 * mm,
    each = (h - 2 * M - 2 * gap) / 3;
  const half = (w - 2 * M - 14 * mm) / 2,
    top = each * 0.46;
  return [0, 1, 2].map((i) => {
    const y = M + i * (each + gap);
    const right = M + half + 14 * mm;
    const low = { y: y + top + 4 * mm, h: each - top - 4 * mm, w: half };
    return { left: { x: M, y, w: half, h: top }, right: { x: right, y, w: half, h: top }, same: { x: M, ...low }, other: { x: right, ...low } };
  });
}
/** Three numbers on a page, each with a row of pictures and room for the story they tell. */
export function storyBlocks(w: number, h: number): (Area & { pictures: number })[] {
  const gap = 10 * mm,
    each = (h - 2 * M - 2 * gap) / 3;
  return [0, 1, 2].map((i) => ({ x: M, y: M + i * (each + gap), w: w - 2 * M, h: each, pictures: 42 * mm }));
}

interface Def {
  id: string;
  name: string;
  group: string;
  /** where text should start so it doesn't run over the margin */
  left?: number;
  draw: (p: Pen) => void;
}

const DAYS = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];
const M = 12 * mm; // page border of the planners

/** squares with a blank frame around them, centred */
function framed(p: Pen, step: number, border: number) {
  const nx = Math.floor((p.w - border * 2) / step),
    ny = Math.floor((p.h - border * 2) / step);
  p.squares(step, (p.w - nx * step) / 2, (p.h - ny * step) / 2, nx * step, ny * step);
}

function header(p: Pen, labels: [string, number][]) {
  let x = M;
  const total = labels.reduce((n, l) => n + l[1], 0);
  for (const [t, share] of labels) {
    const w = ((p.w - 2 * M) * share) / total;
    p.text(t, x, M + 4 * mm, 9);
    p.hl(M + 10 * mm, x, x + w - 5 * mm, p.strong, 0.8);
    x += w;
  }
  return M + 18 * mm;
}

export const TEMPLATES: Def[] = [
  // ------------------------------------------------------------ writing
  { id: "blank", name: "Leer", group: "Schreiben", draw: () => {} },
  {
    id: "lined",
    name: "Liniert mit Rand",
    group: "Schreiben",
    left: 24 * mm,
    draw: (p) => {
      p.rule(8 * mm, 25 * mm, p.h - 10 * mm);
      p.vl(22 * mm, 0, p.h, p.margin, 0.7);
    },
  },
  { id: "lined-plain", name: "Liniert", group: "Schreiben", draw: (p) => p.rule(8 * mm, 25 * mm, p.h - 10 * mm) },
  {
    id: "lined-narrow",
    name: "Eng liniert",
    group: "Schreiben",
    left: 24 * mm,
    draw: (p) => {
      p.rule(6 * mm, 22 * mm, p.h - 8 * mm);
      p.vl(22 * mm, 0, p.h, p.margin, 0.7);
    },
  },
  {
    id: "lined-both",
    name: "Liniert, Rand beidseitig",
    group: "Schreiben",
    left: 24 * mm,
    draw: (p) => {
      p.rule(8 * mm, 25 * mm, p.h - 10 * mm);
      p.vl(22 * mm, 0, p.h, p.margin, 0.7);
      p.vl(p.w - 22 * mm, 0, p.h, p.margin, 0.7);
    },
  },
  {
    id: "cornell",
    name: "Cornell",
    group: "Schreiben",
    draw: (p) => {
      const top = 22 * mm,
        end = p.h - 50 * mm;
      p.rule(8 * mm, top, end);
      p.vl(p.w * 0.3, top - 8 * mm, end, p.strong, 0.9);
      p.hl(end, 0, p.w, p.strong, 0.9);
      p.hl(top - 8 * mm, 0, p.w, p.strong, 0.9);
    },
  },
  {
    id: "cornell-grid",
    name: "Cornell kariert",
    group: "Schreiben",
    draw: (p) => {
      const s = 5 * mm,
        end = Math.round((p.h - 50 * mm) / s) * s,
        cue = Math.round((p.w * 0.3) / s) * s;
      p.grid(s);
      p.vl(cue, 3 * s, end, p.strong, 1);
      p.hl(end, 0, p.w, p.strong, 1);
      p.hl(3 * s, 0, p.w, p.strong, 1);
    },
  },
  {
    id: "columns",
    name: "Zwei Spalten",
    group: "Schreiben",
    draw: (p) => {
      p.rule(8 * mm, 25 * mm, p.h - 10 * mm);
      p.vl(p.w / 2, 17 * mm, p.h - 10 * mm, p.strong, 0.9);
    },
  },
  {
    id: "vocab",
    name: "Vokabeln",
    group: "Schreiben",
    draw: (p) => {
      p.rule(8 * mm, 25 * mm, p.h - 10 * mm);
      p.vl(p.w * 0.36, 0, p.h, p.margin, 0.7);
      p.vl(p.w * 0.72, 0, p.h, p.margin, 0.7);
    },
  },
  // ------------------------------------------------------------ squares and dots
  { id: "grid", name: "Kariert", group: "Kariert", draw: (p) => p.grid(5 * mm) },
  {
    id: "grid-margin",
    name: "Kariert mit Rand",
    group: "Kariert",
    left: 27 * mm,
    draw: (p) => {
      p.grid(5 * mm);
      p.vl(25 * mm, 0, p.h, p.margin, 0.9);
    },
  },
  {
    id: "grid-right",
    name: "Kariert, Rand rechts",
    group: "Kariert",
    draw: (p) => {
      p.grid(5 * mm);
      p.vl(Math.floor((p.w - 25 * mm) / (5 * mm)) * 5 * mm, 0, p.h, p.margin, 0.9);
    },
  },
  {
    id: "grid-both",
    name: "Kariert, Rand beidseitig",
    group: "Kariert",
    left: 27 * mm,
    draw: (p) => {
      p.grid(5 * mm);
      p.vl(25 * mm, 0, p.h, p.margin, 0.9);
      p.vl(Math.floor((p.w - 25 * mm) / (5 * mm)) * 5 * mm, 0, p.h, p.margin, 0.9);
    },
  },
  { id: "grid-frame", name: "Kariert mit Rahmen", group: "Kariert", left: 13 * mm, draw: (p) => framed(p, 5 * mm, 10 * mm) },
  { id: "grid-small", name: "Klein kariert (4 mm)", group: "Kariert", draw: (p) => p.grid(4 * mm) },
  { id: "grid-large", name: "Groß kariert (10 mm)", group: "Kariert", draw: (p) => p.grid(10 * mm) },
  { id: "dotted", name: "Gepunktet", group: "Kariert", draw: (p) => p.points(5 * mm) },
  { id: "dotted-large", name: "Gepunktet, weit", group: "Kariert", draw: (p) => p.points(7 * mm, 0.9) },
  {
    id: "dotted-margin",
    name: "Gepunktet mit Rand",
    group: "Kariert",
    left: 27 * mm,
    draw: (p) => {
      p.points(5 * mm);
      p.vl(22.5 * mm, 0, p.h, p.margin, 0.9);
    },
  },
  // ------------------------------------------------------------ maths and science
  {
    id: "exercise",
    name: "Übungsblatt",
    group: "Mathe & Technik",
    draw: (p) => {
      const top = header(p, [["Modul", 3], ["Blatt", 1], ["Datum", 1.4]]);
      const s = 5 * mm,
        nx = Math.floor((p.w - 20 * mm) / s);
      p.squares(s, (p.w - nx * s) / 2, top, nx * s, p.h - top - 10 * mm);
    },
  },
  {
    id: "millimeter",
    name: "Millimeterpapier",
    group: "Mathe & Technik",
    draw: (p) => {
      const nx = Math.floor((p.w - 10 * mm) / (10 * mm)),
        ny = Math.floor((p.h - 10 * mm) / (10 * mm));
      const x = (p.w - nx * 10 * mm) / 2,
        y = (p.h - ny * 10 * mm) / 2,
        w = nx * 10 * mm,
        h = ny * 10 * mm;
      p.squares(mm, x, y, w, h, p.fine, 0.2);
      p.squares(5 * mm, x, y, w, h, p.line, 0.45);
      p.squares(10 * mm, x, y, w, h, p.strong, 0.7);
    },
  },
  {
    id: "axes",
    name: "Koordinatensystem",
    group: "Mathe & Technik",
    draw: (p) => {
      const s = 5 * mm,
        nx = Math.floor((p.w - 20 * mm) / s / 2) * 2,
        ny = Math.floor((p.h - 20 * mm) / s / 2) * 2;
      p.axes((p.w - nx * s) / 2, (p.h - ny * s) / 2, nx * s, ny * s);
    },
  },
  {
    id: "axes4",
    name: "4 Koordinatensysteme",
    group: "Mathe & Technik",
    draw: (p) => {
      const s = 5 * mm,
        nx = Math.floor((p.w / 2 - 15 * mm) / s / 2) * 2,
        ny = Math.floor((p.h / 2 - 20 * mm) / s / 2) * 2;
      for (const i of [0, 1])
        for (const j of [0, 1]) p.axes((p.w / 2) * i + (p.w / 2 - nx * s) / 2, (p.h / 2) * j + (p.h / 2 - ny * s) / 2, nx * s, ny * s);
    },
  },
  {
    id: "iso",
    name: "Isometrisch",
    group: "Mathe & Technik",
    draw: (p) => {
      const s = 6 * mm,
        row = (s * Math.sqrt(3)) / 2;
      for (let x = s / 2; x < p.w; x += row) p.vl(x, 0, p.h, p.fine, 0.5);
      const k = 1 / Math.sqrt(3); // slope of the 30° lines
      for (const dir of [1, -1])
        for (let c = -p.w * k - s; c < p.h + p.w * k + s; c += s) {
          // y = c + dir·k·(x − s/2), clipped to the page
          const f = (y: number) => s / 2 + (y - c) / (dir * k);
          const x1 = Math.max(0, Math.min(f(0), f(p.h))),
            x2 = Math.min(p.w, Math.max(f(0), f(p.h)));
          if (x2 > x1) p.lines.push({ x1, y1: c + dir * k * (x1 - s / 2), x2, y2: c + dir * k * (x2 - s / 2), color: p.fine, width: 0.5 });
        }
    },
  },
  {
    id: "hex",
    name: "Sechsecke (Chemie)",
    group: "Mathe & Technik",
    draw: (p) => {
      const a = 4.5 * mm,
        dx = a * Math.sqrt(3);
      for (let r = 0, y = 0; y < p.h + a; r++, y += a * 1.5)
        for (let x = r % 2 ? dx / 2 : 0; x < p.w + dx; x += dx) {
          const add = (x1: number, y1: number, x2: number, y2: number) => p.lines.push({ x1, y1, x2, y2, color: p.fine, width: 0.5 });
          add(x, y - a, x + dx / 2, y - a / 2);
          add(x, y - a, x - dx / 2, y - a / 2);
          add(x - dx / 2, y - a / 2, x - dx / 2, y + a / 2);
        }
    },
  },
  // ------------------------------------------------------------ planning
  {
    id: "lecture",
    name: "Vorlesung",
    group: "Planen",
    draw: (p) => {
      const top = header(p, [["Thema", 3], ["Modul", 1.6], ["Datum", 1.2]]);
      const end = p.h - 48 * mm;
      p.rule(8 * mm, top + 8 * mm, end, M, p.w - M);
      p.list("Offene Fragen", M, end + 16 * mm, (p.w - 2 * M) / 2 - 4 * mm, 24 * mm);
      p.list("Das Wichtigste", p.w / 2 + 4 * mm, end + 16 * mm, (p.w - 2 * M) / 2 - 4 * mm, 24 * mm);
    },
  },
  {
    id: "timetable",
    name: "Stundenplan",
    group: "Planen",
    draw: (p) => {
      const x = M + 14 * mm,
        y = M + 10 * mm,
        w = (p.w - M - x) / 5,
        rows = 12,
        h = (p.h - M - y) / rows;
      DAYS.slice(0, 5).forEach((d, i) => p.text(d, x + i * w + 4, y - 5, 10));
      for (let i = 0; i <= rows; i++) {
        p.hl(y + i * h, M, p.w - M, p.strong, 0.7);
        if (i < rows) p.text(`${8 + i}:00`, M + 2, y + i * h + 11, 8.5);
      }
      for (let i = 0; i <= 5; i++) p.vl(x + i * w, y, y + rows * h, p.strong, 0.7);
    },
  },
  {
    id: "week",
    name: "Wochenplan",
    group: "Planen",
    draw: (p) => {
      p.text("Woche", M, M + 4 * mm, 9);
      p.hl(M + 7 * mm, M, M + 60 * mm, p.strong, 0.8);
      const top = M + 14 * mm,
        w = (p.w - 2 * M - 6 * mm) / 2,
        h = (p.h - M - top - 12 * mm) / 4;
      [...DAYS, "Notizen"].forEach((d, i) => {
        const x = M + (i % 2) * (w + 6 * mm),
          y = top + Math.floor(i / 2) * (h + 4 * mm);
        p.box(x, y, w, h);
        p.text(d, x + 6, y + 14, 10);
      });
    },
  },
  {
    id: "day",
    name: "Tagesplan",
    group: "Planen",
    draw: (p) => {
      const top = header(p, [["Datum", 1], ["Ziel des Tages", 2.4]]) + 4 * mm;
      const w = (p.w - 2 * M) * 0.52,
        rows = 15,
        h = (p.h - M - top) / rows;
      for (let i = 0; i <= rows; i++) {
        p.hl(top + i * h, M, M + w, p.strong, 0.6);
        if (i < rows) p.text(`${7 + i}:00`, M + 2, top + i * h + 11, 8.5);
      }
      p.vl(M + 13 * mm, top, top + rows * h, p.strong, 0.7);
      const x = M + w + 8 * mm;
      p.list("Aufgaben", x, top, p.w - M - x, (p.h - M - top) * 0.55, 8 * mm, true);
      p.list("Notizen", x, top + (p.h - M - top) * 0.64, p.w - M - x, (p.h - M - top) * 0.36);
    },
  },
  {
    id: "todo",
    name: "To-do-Liste",
    group: "Planen",
    draw: (p) => p.list("Aufgaben", M, M + 10 * mm, p.w - 2 * M, p.h - 2 * M - 10 * mm, 9 * mm, true),
  },
  {
    id: "month",
    name: "Monatsübersicht",
    group: "Planen",
    draw: (p) => {
      p.text("Monat", M, M + 4 * mm, 9);
      p.hl(M + 7 * mm, M, M + 60 * mm, p.strong, 0.8);
      const y = M + 18 * mm,
        w = (p.w - 2 * M) / 7,
        h = (p.h - M - y) / 6;
      DAYS.forEach((d, i) => p.text(d.slice(0, 2), M + i * w + 4, y - 5, 10));
      for (let i = 0; i <= 6; i++) p.hl(y + i * h, M, p.w - M, p.strong, 0.7);
      for (let i = 0; i <= 7; i++) p.vl(M + i * w, y, y + 6 * h, p.strong, 0.7);
    },
  },
  // ------------------------------------------------------------ learning
  {
    id: "links",
    name: "Verknüpfen",
    group: "Lernen",
    draw: (p) => {
      for (const b of linkBlocks(p.w, p.h)) {
        for (const r of [b.left, b.right]) p.box(r.x, r.y, r.w, r.h);
        const x = b.left.x + b.left.w,
          y = b.left.y + b.left.h / 2;
        // the two sides are tied together
        for (const d of [-4, 4]) p.hl(y + d, x + 4, b.right.x - 4, p.ink, 1.4);
        p.text("Gleich", b.same.x, b.same.y + 9, 10);
        p.text("Anders", b.other.x, b.other.y + 9, 10);
        for (const r of [b.same, b.other]) for (let y = r.y + 14 + 7.5 * mm; y <= r.y + r.h + 0.01; y += 7.5 * mm) p.hl(y, r.x, r.x + r.w);
      }
    },
  },
  {
    id: "map",
    name: "Landkarte",
    group: "Lernen",
    draw: (p) => {
      const top = header(p, [["Thema", 1]]) + 5 * mm;
      const end = p.h - M - 26 * mm;
      const known = M + (p.w - 2 * M) * 0.24;
      p.points(5 * mm, 0.6);
      p.box(M, top, p.w - 2 * M, end - top);
      p.vl(known, top, end, p.strong, 0.8);
      p.text("Kenne ich schon", M + 6, top + 14, 10);
      p.text("Neu", known + 6, top + 14, 10);
      // what is new grows out of what is known
      for (const f of [0.3, 0.55, 0.8]) p.arrow(known - 9 * mm, top + (end - top) * f, known + 9 * mm, top + (end - top) * f);
      p.text("In einem Satz", M, end + 7 * mm, 10);
      for (const d of [15, 24]) p.hl(end + d * mm, M, p.w - M, p.strong, 0.7);
    },
  },
  {
    id: "steps",
    name: "Schritt für Schritt",
    group: "Lernen",
    draw: (p) => {
      const top = header(p, [["So geht", 1]]) + 10 * mm;
      const end = p.h - M - 14 * mm;
      const why = M + (p.w - 2 * M) * 0.64;
      p.text("Schritt", M + 10 * mm, top - 5, 10);
      p.text("Warum", why + 6, top - 5, 10);
      const n = Math.max(4, Math.min(8, Math.floor((end - top) / (24 * mm))));
      const h = (end - top) / n;
      for (let i = 0; i <= n; i++) p.hl(top + i * h, M, p.w - M, p.strong, 0.7);
      for (let i = 1; i <= n; i++) p.text(`${i}`, M + 4, top + (i - 1) * h + 20, 16);
      p.vl(M + 8 * mm, top, end, p.strong, 0.7);
      p.vl(why, top, end, p.strong, 0.7);
      p.text("Ohne Hilfe geschafft", M, end + 9 * mm, 10);
      for (let i = 0; i < 5; i++) p.box(M + 42 * mm + i * 9 * mm, end + 5 * mm, 5.5 * mm, 5.5 * mm);
    },
  },
  {
    id: "questions",
    name: "Drei Fragen",
    group: "Lernen",
    draw: (p) => {
      const top = header(p, [["Thema", 1]]) + 4 * mm;
      const h = (p.h - M - top) / 3;
      const mid = M + (p.w - 2 * M) * 0.4;
      ["Was ist es?", "Was ist anders als bei …?", "Warum ist das so?"].forEach((t, i) => {
        const y = top + i * h;
        p.box(M, y, p.w - 2 * M, h - 5 * mm);
        p.text(t, M + 6, y + 15, 11);
        p.text("Antwort", mid + 6, y + 15, 10);
        p.vl(mid, y, y + h - 5 * mm, p.strong, 0.8);
        for (let yy = y + 14 * mm; yy < y + h - 7 * mm; yy += 8 * mm) p.hl(yy, M, p.w - M);
      });
    },
  },
  {
    id: "explain",
    name: "Erklären",
    group: "Lernen",
    draw: (p) => {
      const top = header(p, [["Thema", 1]]) + 10 * mm;
      const room = p.h - M - top;
      p.list("So erkläre ich es jemandem, der es nicht kennt", M, top, p.w - 2 * M, room * 0.42);
      const y = top + room * 0.42 + 13 * mm;
      const w = (p.w - 2 * M - 8 * mm) / 2;
      p.list("Hier stocke ich", M, y, w, room * 0.2);
      p.list("Mein Beispiel", M + w + 8 * mm, y, w, room * 0.2);
      const z = y + room * 0.2 + 13 * mm;
      p.list("Noch einmal, einfacher", M, z, p.w - 2 * M, p.h - M - z);
    },
  },
  {
    id: "mistakes",
    name: "Fehlerheft",
    group: "Lernen",
    draw: (p) => {
      const n = Math.max(2, Math.round((p.h - 2 * M) / (62 * mm)));
      const h = (p.h - 2 * M + 5 * mm) / n;
      const w = (p.w - 2 * M) / 2;
      for (let i = 0; i < n; i++) {
        const y = M + i * h,
          b = h - 5 * mm;
        p.squares(5 * mm, M, y + 6 * mm, p.w - 2 * M, b - 17 * mm);
        p.box(M, y, p.w - 2 * M, b);
        p.vl(M + w, y, y + b - 11 * mm, p.strong, 0.8);
        p.hl(y + b - 11 * mm, M, p.w - M, p.strong, 0.8);
        p.text("Mein Fehler", M + 6, y + 13, 10);
        p.text("So ist es richtig", M + w + 6, y + 13, 10);
        p.text("Merken", M + 6, y + b - 4 * mm, 10);
        // done once more on three different days
        for (let k = 0; k < 3; k++) p.box(p.w - M - (k + 1) * 8 * mm, y + b - 8 * mm, 5 * mm, 5 * mm);
      }
    },
  },
  {
    id: "evidence",
    name: "Belege",
    group: "Lernen",
    draw: (p) => {
      const top = header(p, [["Thema", 1]]) + 10 * mm;
      const cols: [string, number][] = [["Behauptung", 0.32], ["Beleg, Zahl oder Beispiel", 0.44], ["Woher", 0.24]];
      const n = Math.max(3, Math.floor((p.h - M - top) / (30 * mm)));
      const h = (p.h - M - top) / n;
      let x = M;
      for (const [t, share] of cols) {
        p.text(t, x + 5, top - 5, 10);
        p.vl(x, top, p.h - M, p.strong, 0.7);
        x += (p.w - 2 * M) * share;
      }
      p.vl(p.w - M, top, p.h - M, p.strong, 0.7);
      for (let i = 0; i <= n; i++) p.hl(top + i * h, M, p.w - M, p.strong, 0.7);
    },
  },
  {
    id: "recall",
    name: "Aus dem Kopf",
    group: "Lernen",
    draw: (p) => {
      const top = header(p, [["Thema", 2.4], ["Datum", 1]]) + 4 * mm;
      const x = p.w - M - (p.w - 2 * M) * 0.26;
      p.rule(8 * mm, top + 8 * mm, p.h - M, M, x - 4 * mm);
      p.vl(x, top, p.h - M, p.margin, 0.9);
      p.text("Hat gefehlt", x + 6, top + 14, 10, p.margin);
    },
  },
  {
    id: "story",
    name: "Zahlenbilder",
    group: "Lernen",
    draw: (p) => {
      for (const b of storyBlocks(p.w, p.h)) {
        p.box(b.x, b.y, b.w, b.pictures);
        for (let y = b.y + b.pictures + 9 * mm; y <= b.y + b.h + 0.01; y += 8 * mm) p.hl(y, b.x, b.x + b.w);
      }
    },
  },
  // ------------------------------------------------------------ music
  {
    id: "music",
    name: "Notenlinien",
    group: "Planen",
    draw: (p) => {
      const s = 1.9 * mm;
      for (let y = 20 * mm; y + 4 * s < p.h - 12 * mm; y += 21 * mm) for (let i = 0; i < 5; i++) p.hl(y + i * s, M, p.w - M, p.ink, 0.5);
    },
  },
];

export const TEMPLATE_GROUPS = [...new Set(TEMPLATES.map((t) => t.group))];

const byId = new Map(TEMPLATES.map((t) => [t.id, t]));

export function templateName(id: string) {
  return byId.get(id)?.name ?? "Leer";
}

/** Left edge for typed text on this template. */
export function templateLeft(id: string) {
  return byId.get(id)?.left ?? 44;
}

export function templateShapes(id: string, w: number, h: number, dark: boolean): Shapes {
  const p = new Pen(w, h, dark);
  if (isCalendar(id)) drawCalendar(id, p);
  else byId.get(id)?.draw(p);
  return p;
}

/** Which calendar page a tap on this one leads to (the beginning of its template's name). */
export function calendarTap(page: { template: string; width: number; height: number }, x: number, y: number): string | null {
  if (!isCalendar(page.template)) return null;
  const hit = (t: Tap) => x >= t.x && x <= t.x + t.w && y >= t.y && y <= t.y + t.h;
  return drawCalendar(page.template, new Pen(page.width, page.height, false)).find(hit)?.to ?? null;
}

/** Paper for one more page: a second page for the same week would make no sense. */
export const paperAfter = (id: string) => (isCalendar(id) ? "dotted" : id);

// ------------------------------------------------------------------ paper sizes

export interface PaperSize {
  id: string;
  name: string;
  width: number;
  height: number;
}

export const PAPER_SIZES: PaperSize[] = [
  { id: "a4", name: "A4", width: 595.28, height: 841.89 },
  { id: "a5", name: "A5", width: 419.53, height: 595.28 },
  { id: "a3", name: "A3", width: 841.89, height: 1190.55 },
  { id: "letter", name: "Letter", width: 612, height: 792 },
  { id: "ipad", name: "iPad", width: 595.28, height: 793.7 },
  { id: "square", name: "Quadrat", width: 720, height: 720 },
];
