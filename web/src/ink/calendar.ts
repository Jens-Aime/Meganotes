// Calendar notebooks: a year, its months and its weeks as pages, connected by taps. A page is
// described by its template name alone ("cal-m-2027-01"), so it is drawn, synced and exported
// like any other paper.
import type { Pen } from "./templates";

const mm = 72 / 25.4;
const MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
const DAYS = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];

// days are counted in UTC: no daylight saving in between
const utc = (y: number, m: number, d = 1) => new Date(Date.UTC(y, m, d));
const plus = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const weekday = (d: Date) => (d.getUTCDay() + 6) % 7;
const monday = (d: Date) => plus(d, -weekday(d));
const monthId = (d: Date) => "cal-m-" + iso(d).slice(0, 7);
const weekId = (d: Date) => "cal-w-" + iso(monday(d));

export function weekOf(d: Date) {
  const thursday = plus(monday(d), 3);
  return 1 + Math.round((thursday.getTime() - plus(monday(utc(thursday.getUTCFullYear(), 0, 4)), 3).getTime()) / (7 * 86_400_000));
}

/** Holidays all over Germany. */
export function holidays(year: number) {
  // Easter (Gauss, after Lichtenberg)
  const k = Math.floor(year / 100),
    m = 15 + Math.floor((3 * k + 3) / 4) - Math.floor((8 * k + 13) / 25),
    s = 2 - Math.floor((3 * k + 3) / 4),
    a = year % 19,
    d = (19 * a + m) % 30,
    r = Math.floor((d + Math.floor(a / 11)) / 29),
    full = 21 + d - r,
    sunday = 7 - ((year + Math.floor(year / 4) + s) % 7),
    easter = utc(year, 2, full + 7 - ((full - sunday) % 7));
  return new Map([
    [`${year}-01-01`, "Neujahr"],
    [iso(plus(easter, -2)), "Karfreitag"],
    [iso(plus(easter, 1)), "Ostermontag"],
    [`${year}-05-01`, "Tag der Arbeit"],
    [iso(plus(easter, 39)), "Himmelfahrt"],
    [iso(plus(easter, 50)), "Pfingstmontag"],
    [`${year}-10-03`, "Tag der Einheit"],
    [`${year}-12-25`, "1. Weihnachtstag"],
    [`${year}-12-26`, "2. Weihnachtstag"],
  ]);
}
const known = new Map<number, Map<string, string>>();
function holiday(d: Date) {
  const y = d.getUTCFullYear();
  if (!known.has(y)) known.set(y, holidays(y));
  return known.get(y)!.get(iso(d));
}

export interface Tap {
  x: number;
  y: number;
  w: number;
  h: number;
  /** template of the page it leads to */
  to: string;
}
interface Parsed {
  kind: "y" | "m" | "w";
  date: Date;
}
export const isCalendar = (template: string) => template.startsWith("cal-");
function parse(template: string): Parsed | null {
  const m = /^cal-(?:([ym])-(\d{4})-(\d\d)|(w)-(\d{4})-(\d\d)-(\d\d))$/.exec(template);
  if (!m) return null;
  const date = utc(+(m[2] ?? m[5]), +(m[3] ?? m[6]) - 1, +(m[7] ?? 1));
  // no 31 February, and weeks begin on Monday
  if (iso(date).slice(0, m[4] ? 10 : 7) !== template.slice(6) || (m[4] && weekday(date))) return null;
  return { kind: (m[1] ?? m[4]) as Parsed["kind"], date };
}

/** The pages of twelve months from `start` ("2027-01"): template and name for the bookmarks. */
export function calendarPages(start: string): { template: string; name?: string }[] {
  const first = utc(+start.slice(0, 4), +start.slice(5) - 1);
  const pages: { template: string; name?: string }[] = [{ template: "cal-y-" + start, name: calendarName(start) }];
  let week = monday(first);
  for (let i = 0; i < 12; i++) {
    const month = utc(first.getUTCFullYear(), first.getUTCMonth() + i);
    const next = utc(first.getUTCFullYear(), first.getUTCMonth() + i + 1);
    pages.push({ template: monthId(month), name: `${MONTHS[month.getUTCMonth()]} ${month.getUTCFullYear()}` });
    for (; week < next; week = plus(week, 7)) pages.push({ template: weekId(week) });
  }
  return pages;
}
/** "2027" or "Schuljahr 2026/27" */
export function calendarName(start: string) {
  const y = +start.slice(0, 4);
  return start.endsWith("-01") ? String(y) : `${start.endsWith("-08") ? "Schuljahr " : ""}${y}/${String(y + 1).slice(2)}`;
}

/** Draws the page and says where a tap leads. */
export function drawCalendar(template: string, p: Pen): Tap[] {
  const page = parse(template);
  if (!page) return [];
  const taps: Tap[] = [];
  const M = 12 * mm;
  const big = Math.min(22, p.w * 0.037);
  const { kind, date } = page;
  const red = (d: Date) => weekday(d) === 6 || !!holiday(d);

  if (kind === "y") {
    p.text(calendarName(iso(date).slice(0, 7)), M, M + 6 * mm, big);
    const [columns, rows] = p.w > p.h ? [4, 3] : [3, 4];
    const top = M + 16 * mm,
      gap = 7 * mm,
      w = (p.w - 2 * M - (columns - 1) * gap) / columns,
      h = (p.h - M - top - (rows - 1) * gap) / rows;
    for (let i = 0; i < 12; i++) {
      const month = utc(date.getUTCFullYear(), date.getUTCMonth() + i);
      const x = M + (i % columns) * (w + gap),
        y = top + Math.floor(i / columns) * (h + gap);
      p.text(MONTHS[month.getUTCMonth()], x, y + 4 * mm, Math.min(12, w / 11));
      p.hl(y + 6 * mm, x, x + w, p.strong, 0.8);
      const cw = w / 7,
        ch = (h - 8 * mm) / 6,
        size = Math.min(8.5, cw * 0.5);
      for (let d = month; d.getUTCMonth() === month.getUTCMonth(); d = plus(d, 1)) {
        const row = Math.round((monday(d).getTime() - monday(month).getTime()) / (7 * 86_400_000));
        p.text(String(d.getUTCDate()), x + weekday(d) * cw + 1, y + 8 * mm + row * ch + size, size, red(d) ? p.margin : p.ink);
      }
      taps.push({ x, y, w, h, to: monthId(month) });
    }
  }

  if (kind === "m") {
    p.text(`${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`, M, M + 6 * mm, big);
    taps.push({ x: 0, y: 0, w: p.w, h: M + 9 * mm, to: "cal-y" });
    const from = monday(date);
    const rows = Math.ceil((weekday(date) + new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate()) / 7);
    const x = M + 7 * mm,
      y = M + 20 * mm,
      w = (p.w - M - x) / 7,
      h = Math.min((p.h - M - y) / rows, w * 1.5),
      end = y + rows * h;
    DAYS.forEach((d, i) => p.text(d.slice(0, 2), x + i * w + 4, y - 5, 10));
    for (let i = 0; i <= rows; i++) p.hl(y + i * h, x, p.w - M, p.strong, 0.7);
    for (let i = 0; i <= 7; i++) p.vl(x + i * w, y, end, p.strong, 0.7);
    for (let r = 0; r < rows; r++) {
      p.text(String(weekOf(plus(from, r * 7))), M, y + r * h + 11, 8);
      for (let i = 0; i < 7; i++) {
        const d = plus(from, r * 7 + i);
        if (d.getUTCMonth() !== date.getUTCMonth()) continue;
        p.text(String(d.getUTCDate()), x + i * w + 4, y + r * h + 13, 11, red(d) ? p.margin : p.ink);
        const name = holiday(d);
        if (name) p.text(name, x + i * w + 4, y + r * h + h - 5, Math.min(6.5, (w - 6) / name.length / 0.52), p.margin);
      }
      taps.push({ x: 0, y: y + r * h, w: p.w, h, to: weekId(plus(from, r * 7)) });
    }
    // what is left of the page is for notes
    if (p.h - M - end > 24 * mm) p.list("Notizen", M, end + 14 * mm, p.w - 2 * M, p.h - M - end - 14 * mm);
  }

  if (kind === "w") {
    const last = plus(date, 6);
    const part = (d: Date, year: boolean) => `${d.getUTCDate()}. ${MONTHS[d.getUTCMonth()]}${year ? " " + d.getUTCFullYear() : ""}`;
    const same = date.getUTCMonth() === last.getUTCMonth();
    p.text(`${same ? `${date.getUTCDate()}.` : part(date, date.getUTCFullYear() !== last.getUTCFullYear())} – ${part(last, true)}`, M, M + 6 * mm, big);
    const kw = `KW ${weekOf(date)}`;
    p.text(kw, p.w - M - kw.length * 6.4, M + 6 * mm, 11);
    // the month most of the week belongs to
    taps.push({ x: 0, y: 0, w: p.w, h: M + 9 * mm, to: monthId(plus(date, 3)) });
    const top = M + 13 * mm,
      gap = 4 * mm,
      w = (p.w - 2 * M - gap) / 2,
      h = (p.h - M - top - 3 * gap) / 4;
    [...DAYS, "Notizen"].forEach((name, i) => {
      const x = M + (i % 2) * (w + gap),
        y = top + Math.floor(i / 2) * (h + gap),
        d = plus(date, i),
        free = i < 7 ? holiday(d) : undefined;
      p.box(x, y, w, h);
      p.text(i < 7 ? `${name}, ${d.getUTCDate()}.${free ? ` · ${free}` : ""}` : name, x + 7, y + 15, 10.5, i < 7 && red(d) ? p.margin : p.ink);
      for (let yy = y + 15 * mm; yy < y + h - 3 * mm; yy += 8 * mm) p.hl(yy, x + 7, x + w - 7);
    });
  }
  return taps;
}
