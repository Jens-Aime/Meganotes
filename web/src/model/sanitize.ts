// A backup may come from anywhere. Only well-formed data with known fields gets into
// the database, so a broken or manipulated file can never make the app unusable.
import { readTarget } from "./jump";
import type { Card, Exam, Grade, Lesson, Folder, Notebook, Page, PageItem, PlanStep, Point, Recording, SavedElement, Session, Stroke, Todo, TopicCheck, TutorMark } from "./types";

type Raw = Record<string, unknown>;

const obj = (v: unknown): Raw => (v && typeof v === "object" ? (v as Raw) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const text = (v: unknown, max = 500, or = "") => (typeof v === "string" ? v.slice(0, max) : or);
const id = (v: unknown) => (typeof v === "string" && v.length > 0 && v.length <= 100 ? v : null);
const num = (v: unknown, min: number, max: number, or: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : or);
export const cleanIds = (v: unknown) => list(v).flatMap((x) => id(x) ?? []);
const time = (v: unknown) => num(v, 0, 8e15, 0);
const color = (v: unknown, or = "#1d1d1f") => (typeof v === "string" && /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%/]{3,40}\))$/i.test(v) ? v : or);
const pick = <T extends string>(v: unknown, all: readonly T[], or: T) => (all.includes(v as T) ? (v as T) : or);
const FAR = 1e5;

function compact<T>(items: (T | null)[]): T[] {
  return items.filter((x): x is T => x !== null);
}

export function cleanStroke(v: unknown): Stroke | null {
  const s = obj(v);
  const points = list(s.points).flatMap((p): Point[] =>
    Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) ? [[num(p[0], -FAR, FAR, 0), num(p[1], -FAR, FAR, 0), num(p[2], 0, 1, 0.5)]] : [],
  );
  const key = id(s.id);
  if (!key || !points.length) return null;
  return {
    id: key,
    kind: pick(s.kind, ["pen", "highlighter"], "pen"),
    color: color(s.color),
    size: num(s.size, 0.05, 500, 1.5),
    points,
    ...(s.pen !== undefined ? { pen: pick(s.pen, ["fountain", "ballpoint", "brush"], "fountain") } : {}),
    ...(s.sim ? { sim: true } : {}),
    ...(s.res !== undefined ? { res: num(s.res, 0.01, 50, 0.6) } : {}),
    ...(s.shape ? { shape: true } : {}),
    ...(s.fill ? { fill: true } : {}),
    ...(s.dash === "dash" || s.dash === "dot" ? { dash: s.dash } : {}),
    ...(s.t !== undefined ? { t: time(s.t) } : {}),
  };
}

export function cleanItem(v: unknown): PageItem | null {
  const i = obj(v);
  const key = id(i.id);
  if (!key) return null;
  const at = { id: key, x: num(i.x, -FAR, FAR, 0), y: num(i.y, -FAR, FAR, 0), w: num(i.w, 1, FAR, 100), ...(i.rot ? { rot: num(i.rot, -10, 10, 0) } : {}) };
  const h = num(i.h, 1, FAR, 100);
  if (i.type === "text") return { ...at, type: "text", text: text(i.text, 50000), size: num(i.size, 1, 500, 16), color: color(i.color), ...(i.bold ? { bold: true } : {}), ...(i.align === "center" || i.align === "right" ? { align: i.align } : {}), ...(i.bg ? { bg: color(i.bg, "#fff3b0") } : {}), ...(readTarget(i.link) ? { link: i.link as string } : {}), ...(i.math ? { math: true } : {}) };
  if (i.type === "tape") return { ...at, type: "tape", h, color: color(i.color, "#f2a65a"), ...(i.open ? { open: true } : {}) };
  const fileId = id(i.fileId);
  return i.type === "image" && fileId ? { ...at, type: "image", h, fileId } : null;
}

function cleanMark(v: unknown): TutorMark | null {
  const m = obj(v);
  const key = id(m.id);
  if (!key) return null;
  const n = (x: unknown) => num(x, 0, 1, 0);
  return { id: key, kind: pick(m.kind, ["error", "hint", "good"], "hint"), text: text(m.text, 5000), x: n(m.x), y: n(m.y), w: n(m.w), h: n(m.h) };
}

export function cleanPage(v: unknown): Page | null {
  const p = obj(v);
  const key = id(p.id),
    notebookId = id(p.notebookId);
  if (!key || !notebookId) return null;
  const pdf = obj(p.pdf),
    fileId = id(pdf.fileId);
  return {
    id: key,
    notebookId,
    width: num(p.width, 20, 20000, 595.28),
    height: num(p.height, 20, 20000, 841.89),
    template: text(p.template, 60, "blank"),
    paper: color(p.paper, "#ffffff"),
    ...(fileId ? { pdf: { fileId, pageIndex: Math.round(num(pdf.pageIndex, 0, 1e5, 0)), ...(pdf.repeat ? { repeat: true } : {}), ...(pdf.turn ? { turn: Math.round(num(pdf.turn, 0, 270, 0) / 90) * 90 } : {}) } } : {}),
    strokes: compact(list(p.strokes).map(cleanStroke)),
    items: compact(list(p.items).map(cleanItem)),
    marks: compact(list(p.marks).map(cleanMark)),
    ...(typeof p.bookmark === "string" ? { bookmark: text(p.bookmark, 200) } : {}),
    updatedAt: time(p.updatedAt),
  };
}

export function cleanNotebook(v: unknown, pages: Set<string>): Notebook | null {
  const n = obj(v);
  const key = id(n.id);
  const pageIds = [...new Set(list(n.pageIds))].filter((x): x is string => typeof x === "string" && pages.has(x));
  if (!key || !pageIds.length) return null;
  return {
    id: key,
    title: text(n.title, 300, "Ohne Titel"),
    cover: color(n.cover, "#2f4b7c"),
    pageIds,
    createdAt: time(n.createdAt),
    updatedAt: time(n.updatedAt),
    folderId: id(n.folderId),
    ...(n.favorite ? { favorite: true } : {}),
    ...(n.trashedAt ? { trashedAt: time(n.trashedAt) } : {}),
    ...(n.lastPage !== undefined ? { lastPage: Math.round(num(n.lastPage, 0, 1e5, 0)) } : {}),
    ...(Array.isArray(n.seen) ? { seen: cleanIds(n.seen).slice(-60) } : {}),
    ...(n.made === "sheet" || n.made === "tasks" ? { made: n.made } : {}),
    ...(n.openedAt ? { openedAt: time(n.openedAt) } : {}),
  };
}

export function cleanFolders(v: unknown): Folder[] {
  const all = compact(
    list(v).map((x): Folder | null => {
      const f = obj(x);
      const key = id(f.id);
      if (!key) return null;
      return {
        id: key,
        name: text(f.name, 200, "Ordner"),
        createdAt: time(f.createdAt),
        parentId: id(f.parentId),
        ...(f.color !== undefined ? { color: color(f.color, "#7f95d6") } : {}),
      };
    }),
  );
  // folders inside each other in a circle would never be reachable
  const by = new Map(all.map((f) => [f.id, f]));
  for (const f of all) {
    const seen = new Set([f.id]);
    for (let p = f.parentId; p; p = by.get(p)?.parentId) {
      if (seen.has(p)) {
        f.parentId = null;
        break;
      }
      seen.add(p);
    }
  }
  return all;
}

export function cleanElement(v: unknown): SavedElement | null {
  const e = obj(v);
  const key = id(e.id);
  const b = obj(e.bbox);
  const strokes = compact(list(e.strokes).map(cleanStroke)),
    items = compact(list(e.items).map(cleanItem));
  const s = obj(e.sheet),
    fileId = id(s.fileId);
  if (!key || !(strokes.length || items.length || fileId)) return null;
  const sheet = fileId ? { sheet: { fileId, width: num(s.width, 40, 5000, 595.28), height: num(s.height, 40, 5000, 841.89) } } : {};
  const n = (x: unknown, or: number) => num(x, -FAR, FAR, or);
  const place = list(e.place).slice(0, 60).map((p) => [num(list(p)[0], 0, 1, 0.5), num(list(p)[1], 0, 1, 0.5)] as [number, number]);
  return { id: key, name: text(e.name, 200, "Element"), createdAt: time(e.createdAt), strokes, items, bbox: { x: n(b.x, 0), y: n(b.y, 0), w: Math.max(1, n(b.w, 100)), h: Math.max(1, n(b.h, 100)) }, ...sheet, ...(place.length && items.length ? { place } : {}) };
}

export function cleanCard(v: unknown): Card | null {
  const c = obj(v);
  const key = id(c.id),
    notebookId = id(c.notebookId);
  if (!key || !notebookId) return null;
  return {
    id: key,
    notebookId,
    front: text(c.front, 5000),
    back: text(c.back, 5000),
    ...(c.imageSide === "back" ? { imageSide: "back" as const } : {}),
    ...(Array.isArray(c.cover) && c.cover.length ? { cover: c.cover.slice(0, 200).map((r) => [0, 1, 2, 3].map((i) => num(list(r)[i], -1, 2, 0)) as [number, number, number, number]) } : {}),
    ...(typeof c.hint === "string" && c.hint ? { hint: text(c.hint, 500) } : {}),
    createdAt: time(c.createdAt),
    due: time(c.due),
    interval: num(c.interval, 0, 3650, 0),
    ease: num(c.ease, 1.3, 3, 2.5),
    reps: num(c.reps, 0, 1e5, 0),
  };
}

export function cleanRecording(v: unknown): Recording | null {
  const r = obj(v);
  const key = id(r.id),
    notebookId = id(r.notebookId);
  if (!key || !notebookId) return null;
  return { id: key, notebookId, name: text(r.name, 300, "Aufnahme"), startedAt: time(r.startedAt), duration: num(r.duration, 0, 1e9, 0), type: cleanType(r.type) };
}

const day = (v: unknown) => (typeof v === "string" && /^\d{4}-\d\d-\d\d$/.test(v) ? v : null);

export function cleanSession(v: unknown): Session | null {
  const s = obj(v);
  const key = id(s.id);
  if (!key || !time(s.at)) return null;
  return {
    id: key,
    kind: pick(s.kind, ["focus", "cards"], "focus"),
    at: time(s.at),
    ms: num(s.ms, 0, 86400000, 0),
    ...(s.full ? { full: true } : {}),
    ...(s.n !== undefined ? { n: Math.round(num(s.n, 0, 1e5, 0)) } : {}),
    ...(Array.isArray(s.parts) ? { parts: s.parts.slice(0, 50).map((x) => ({ folderId: id(obj(x).folderId), notebookId: id(obj(x).notebookId), ms: num(obj(x).ms, 0, 86400000, 0) })) } : {}),
  };
}

const cleanChecks = (v: unknown): TopicCheck[] =>
  list(v)
    .slice(-3000)
    .flatMap((x) => {
      const t = obj(x);
      return typeof t.topic === "string" && t.topic ? [{ topic: text(t.topic, 500), at: time(t.at), c: Math.round(num(t.c, 0, 2, 0)) as TopicCheck["c"] }] : [];
    });

export function cleanExam(v: unknown): Exam | null {
  const e = obj(v);
  const key = id(e.id),
    on = day(e.day);
  if (!key || !on) return null;
  const page = (x: unknown) => Math.round(num(x, 1, 1e5, 1));
  const plan = list(e.plan).slice(0, 2000).flatMap((x): PlanStep[] => {
    const s = obj(x);
    const sid = id(s.id),
      d = day(s.day),
      notebookId = id(s.notebookId);
    if (!sid || !d) return [];
    return [{ id: sid, day: d, kind: pick(s.kind, ["pages", "cards", "repeat", "test"], "repeat"), ...(notebookId ? { notebookId } : {}), ...(s.from !== undefined ? { from: page(s.from), to: page(s.to) } : {}), ...(s.done ? { done: true } : {}) }];
  });
  return { id: key, title: text(e.title, 200, "Prüfung"), day: on, folderIds: cleanIds(e.folderIds), notebookIds: cleanIds(e.notebookIds), topics: text(e.topics, 5000), ...(e.asked ? { asked: text(e.asked, 5000) } : {}), ...(list(e.checks).length ? { checks: cleanChecks(e.checks) } : {}), ...(id(e.group) ? { group: id(e.group)! } : {}), plan, createdAt: time(e.createdAt) };
}

/** What one member of a study group shares: notes and how far they are. */
export function cleanPart(v: unknown) {
  const p = obj(v);
  return { topics: text(p.topics, 5000), asked: text(p.asked, 5000), done: Math.round(num(p.done, 0, 1, 0) * 100) / 100 };
}

export function cleanLesson(v: unknown): Lesson | null {
  const l = obj(v);
  const key = id(l.id);
  const at = (x: unknown) => (typeof x === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(x) ? x : null);
  const from = at(l.from),
    to = at(l.to),
    title = text(l.title, 60).trim();
  if (!key || !from || !to || from >= to || !title) return null;
  return { id: key, day: Math.round(num(l.day, 1, 7, 1)), from, to, title, room: text(l.room, 30), folderId: id(l.folderId), ...(typeof l.color === "string" && /^#[0-9a-f]{6}$/i.test(l.color) ? { color: l.color } : {}), ...(typeof l.odd === "boolean" ? { odd: l.odd } : {}) };
}

export function cleanGrade(v: unknown): Grade | null {
  const g = obj(v);
  const key = id(g.id);
  const title = text(g.title, 60).trim();
  const scale = (["schule", "punkte", "uni"] as const).find((s) => s === g.scale);
  if (!key || !title || !scale || typeof g.value !== "number") return null;
  return { id: key, title, folderId: id(g.folderId), scale, value: num(g.value, 0, 15, 0), weight: num(g.weight, 0.1, 60, 1), name: text(g.name, 80), day: day(g.day) ?? "2026-01-01", createdAt: time(g.createdAt) };
}

export function cleanTodo(v: unknown): Todo | null {
  const t = obj(v);
  const key = id(t.id);
  const title = text(t.title, 300).trim();
  return key && title ? { id: key, title, day: day(t.day), folderId: id(t.folderId), doneAt: t.doneAt ? time(t.doneAt) : null, createdAt: time(t.createdAt) } : null;
}

/** Only the kinds of files the app itself creates. */
export function cleanType(v: unknown) {
  const t = typeof v === "string" ? v.split(";")[0].trim().toLowerCase() : "";
  return /^(application\/pdf|image\/(png|jpeg|webp|gif)|audio\/(mp4|webm|ogg|mpeg|aac|x-m4a))$/.test(t) ? t : "application/octet-stream";
}
