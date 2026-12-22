// Full backup of everything in the app in one file.
// Layout: "MEGANOT2" | header length (uint32) | JSON header | raw file contents.
// PDFs, images and sound are appended as they are instead of being packed into JSON,
// so even gigabytes of slides don't have to fit into memory.
import { db, packPage, unpackPage } from "./db";
import { cleanCard, cleanElement, cleanExam, cleanFolders, cleanGrade, cleanLesson, cleanNotebook, cleanPage, cleanRecording, cleanSession, cleanTodo, cleanType } from "./sanitize";
import { flushAll } from "./saver";

const MAGIC = "MEGANOT2";
const LAST_KEY = "meganotes.lastBackup";

/** where the contents belong; without it: files */
type Store = "audio" | "cards";

interface FileEntry {
  id: string;
  name: string;
  type: string;
  size: number;
  store?: Store;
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
  const header = {
    createdAt: new Date().toISOString(),
    notebooks: await d.getAll("notebooks"),
    pages: (await d.getAll("pages")).map(unpackPage),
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
async function writeMeta(h: Raw, extra: { audio: Map<string, Blob>; cards: Map<string, Blob> }) {
  const pages = list(h.pages).flatMap((p) => some(cleanPage(p)));
  const known = new Set(pages.map((p) => p.id));
  const notebooks = list(h.notebooks).flatMap((n) => some(cleanNotebook(n, known)));
  const owners = new Set(notebooks.map((n) => n.id));
  const tx = (await db()).transaction(["notebooks", "pages", "folders", "elements", "audio", "cards", "sessions", "exams", "todos", "lessons", "grades"], "readwrite");
  for (const f of cleanFolders(h.folders)) void tx.objectStore("folders").put(f);
  for (const p of pages) void tx.objectStore("pages").put(packPage(p));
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
  if ((await file.slice(0, MAGIC.length).text()) === MAGIC) {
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
    for (const f of files) {
      const type = cleanType(f.type);
      const data = new Blob([await file.slice(pos, pos + f.size).arrayBuffer()], { type });
      pos += f.size;
      if (f.store === "audio" || f.store === "cards") extra[f.store].set(f.id, data);
      else await d.put("files", { id: f.id, name: String(f.name ?? "").slice(0, 300), type, data });
    }
    return writeMeta(h, extra);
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
