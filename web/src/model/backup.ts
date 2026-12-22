// Full backup of everything in the app in one file.
// Layout: "MEGANOT3" | header length (uint32) | JSON header | raw contents.
// PDFs, images and sound are appended as they are instead of being packed into JSON,
// so even gigabytes of slides don't have to fit into memory. Pages, too, one by one:
//   JSON length (uint32) | page as JSON, strokes with their number of points | points (float32)
// "MEGANOT2" had all pages in the header.
import { db, packPage } from "./db";
import { cleanCard, cleanElement, cleanExam, cleanFolders, cleanGrade, cleanLesson, cleanNotebook, cleanPage, cleanRecording, cleanSession, cleanTodo, cleanType } from "./sanitize";
import { flushAll } from "./saver";
import type { Page } from "./types";

const MAGIC = "MEGANOT3";
const OLDER = "MEGANOT2";
const LAST_KEY = "meganotes.lastBackup";

/** where the contents belong; without it: files */
type Store = "audio" | "cards" | "pages";

interface FileEntry {
  id: string;
  name: string;
  type: string;
  size: number;
  store?: Store;
}

function pageBlob(p: Page): Blob {
  // as they lie in the database; very old ones as lists
  const packed = p.strokes.map((s) => ((s.points as unknown) instanceof Float32Array ? (s.points as unknown as Float32Array<ArrayBuffer>) : new Float32Array(s.points.flat())));
  const json = new TextEncoder().encode(JSON.stringify({ ...p, strokes: p.strokes.map((s, i) => ({ ...s, points: packed[i].length / 3 })) }));
  const len = new DataView(new ArrayBuffer(4));
  len.setUint32(0, json.length, true);
  return new Blob([len.buffer, json, ...packed]);
}

/** Anything can be in there: the result still has to be checked. */
function readPage(bytes: ArrayBuffer): unknown {
  const len = new DataView(bytes).getUint32(0, true);
  const p = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 4, len)));
  const points = new Float32Array(bytes.slice(4 + len));
  let at = 0;
  for (const s of list(p?.strokes) as Raw[]) {
    const n = Number(s?.points);
    if (!Number.isSafeInteger(n) || n < 0 || at + n * 3 > points.length) throw new Error("points");
    s.points = Array.from({ length: n }, (_, i) => [points[at + i * 3], points[at + i * 3 + 1], points[at + i * 3 + 2]]);
    at += n * 3;
  }
  return p;
}

export async function createBackup(): Promise<Blob> {
  await flushAll();
  const d = await db();
  const files: FileEntry[] = [];
  const blobs: Blob[] = [];
  const add = (e: Omit<FileEntry, "size">, data: Blob) => {
    files.push({ ...e, size: data.size });
    blobs.push(data);
  };
  for (const f of await d.getAll("files")) add({ id: f.id, name: f.name, type: f.type }, f.data);
  const audio = (await d.getAll("audio")).flatMap(({ data, ...r }) => {
    if (!data) return []; // still running
    add({ id: r.id, name: r.name, type: r.type, store: "audio" }, data);
    return [r];
  });
  const cards = (await d.getAll("cards")).map(({ image, ...c }) => {
    if (image) add({ id: c.id, name: "", type: image.type, store: "cards" }, image);
    return c;
  });
  const notebooks = await d.getAll("notebooks");
  for (const id of await d.getAllKeys("pages")) {
    const p = await d.get("pages", id);
    if (p) add({ id, name: "", type: "", store: "pages" }, pageBlob(p));
  }
  const header = {
    createdAt: new Date().toISOString(),
    notebooks,
    folders: await d.getAll("folders"),
    elements: await d.getAll("elements"),
    audio,
    cards,
    sessions: await d.getAll("sessions"),
    exams: await d.getAll("exams"),
    todos: await d.getAll("todos"),
    lessons: await d.getAll("lessons"),
    grades: await d.getAll("grades"),
    files,
  };
  const json = new TextEncoder().encode(JSON.stringify(header));
  const len = new DataView(new ArrayBuffer(4));
  len.setUint32(0, json.length, true);
  return new Blob([MAGIC, len.buffer, json, ...blobs], { type: "application/octet-stream" });
}

type Raw = Record<string, unknown>;
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const some = <T>(v: T | null): T[] => (v === null ? [] : [v]);

/** Everything except files, checked. Written in one step or not at all. */
async function writeMeta(h: Raw, extra: { audio: Map<string, Blob>; cards: Map<string, Blob> }, packed?: Page[]) {
  const pages = packed ?? list(h.pages).flatMap((p) => some(cleanPage(p))).map(packPage);
  const known = new Set(pages.map((p) => p.id));
  const notebooks = list(h.notebooks).flatMap((n) => some(cleanNotebook(n, known)));
  const owners = new Set(notebooks.map((n) => n.id));
  const tx = (await db()).transaction(["notebooks", "pages", "folders", "elements", "audio", "cards", "sessions", "exams", "todos", "lessons", "grades"], "readwrite");
  for (const f of cleanFolders(h.folders)) void tx.objectStore("folders").put(f);
  for (const p of pages) void tx.objectStore("pages").put(p);
  for (const n of notebooks) void tx.objectStore("notebooks").put(n);
  for (const e of list(h.elements).flatMap((x) => some(cleanElement(x)))) void tx.objectStore("elements").put(e);
  for (const x of list(h.sessions).flatMap((s) => some(cleanSession(s)))) void tx.objectStore("sessions").put(x);
  for (const x of list(h.exams).flatMap((e) => some(cleanExam(e)))) void tx.objectStore("exams").put(x);
  for (const x of list(h.todos).flatMap((t) => some(cleanTodo(t)))) void tx.objectStore("todos").put(x);
  for (const x of list(h.lessons).flatMap((l) => some(cleanLesson(l)))) void tx.objectStore("lessons").put(x);
  for (const x of list(h.grades).flatMap((g) => some(cleanGrade(g)))) void tx.objectStore("grades").put(x);
  for (const r of list(h.audio).flatMap((x) => some(cleanRecording(x)))) {
    const data = extra.audio.get(r.id);
    if (data && owners.has(r.notebookId)) void tx.objectStore("audio").put({ ...r, data });
  }
  for (const c of list(h.cards).flatMap((x) => some(cleanCard(x)))) {
    const image = extra.cards.get(c.id);
    if (owners.has(c.notebookId)) void tx.objectStore("cards").put(image ? { ...c, image } : c);
  }
  await tx.done;
  return { notebooks: notebooks.length };
}

/** Restores a backup. Notebooks contained in it are replaced, all others stay. */
export async function restoreBackup(file: File): Promise<{ notebooks: number }> {
  const invalid = () => new Error("Das ist keine vollständige Meganotes-Sicherung.");
  const d = await db();
  const extra = { audio: new Map<string, Blob>(), cards: new Map<string, Blob>() };
  const magic = await file.slice(0, MAGIC.length).text();
  if (magic === MAGIC || magic === OLDER) {
    const start = MAGIC.length + 4;
    if (file.size < start) throw invalid();
    const len = new DataView(await file.slice(MAGIC.length, start).arrayBuffer()).getUint32(0, true);
    let h: Raw;
    try {
      h = JSON.parse(await file.slice(start, start + len).text());
    } catch {
      throw invalid();
    }
    const files = list(h?.files) as FileEntry[];
    const fine = (f: FileEntry) => !!f && typeof f.id === "string" && !!f.id && Number.isSafeInteger(f.size) && f.size >= 0;
    let pos = start + len;
    // check completeness before touching anything
    if (!Array.isArray(h?.notebooks) || !files.every(fine) || files.reduce((n, f) => n + f.size, pos) !== file.size) throw invalid();
    const pages: Page[] = [];
    if (magic === MAGIC) {
      // before anything is written, so a broken file changes nothing
      let at = pos;
      for (const f of files) {
        if (f.store === "pages") {
          try {
            pages.push(...some(cleanPage(readPage(await file.slice(at, at + f.size).arrayBuffer()))).map(packPage));
          } catch {
            throw invalid();
          }
        }
        at += f.size;
      }
    }
    for (const f of files) {
      if (f.store === "pages") {
        pos += f.size;
        continue;
      }
      const type = cleanType(f.type);
      const data = new Blob([await file.slice(pos, pos + f.size).arrayBuffer()], { type });
      pos += f.size;
      if (f.store === "audio" || f.store === "cards") extra[f.store].set(f.id, data);
      else await d.put("files", { id: f.id, name: String(f.name ?? "").slice(0, 300), type, data });
    }
    return writeMeta(h, extra, magic === MAGIC ? pages : undefined);
  }
  // version 1: plain JSON with base64 files
  let old: Raw;
  try {
    old = JSON.parse(await file.text());
  } catch {
    throw invalid();
  }
  if (old?.app !== "meganotes" || !Array.isArray(old.notebooks)) throw invalid();
  for (const f of list(old.files) as Raw[]) {
    if (typeof f?.id !== "string" || typeof f.data !== "string") throw invalid();
    const type = cleanType(f.type);
    let bytes: Uint8Array<ArrayBuffer>;
    try {
      bytes = Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0));
    } catch {
      throw invalid();
    }
    await d.put("files", { id: f.id, name: String(f.name ?? "").slice(0, 300), type, data: new Blob([bytes], { type }) });
  }
  return writeMeta(old, extra);
}

export function lastBackup(): number {
  try {
    return Number(localStorage.getItem(LAST_KEY)) || 0;
  } catch {
    return 0;
  }
}

export function markBackup() {
  try {
    localStorage.setItem(LAST_KEY, String(Date.now()));
  } catch {
    /* ignore */
  }
}
