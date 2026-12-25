// Audio recordings of a lesson. Strokes carry the time they were written, so the
// ink can follow along during playback. While recording, the sound is stored every
// few seconds: if the app is closed or crashes, only the last seconds are lost.
import { useSyncExternalStore } from "react";
import { db } from "./db";
import { uid } from "./ids";
import { isTalking } from "./spaces";
import type { Recording } from "./types";

const SLICE = 4000;

interface Active {
  rec: Recording;
  recorder: MediaRecorder;
  stream: MediaStream;
  n: number;
  writes: Promise<unknown>;
  error?: string;
}

let active: Active | null = null;
let shown: Recording | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

export const getRecording = () => shown;

/** The recording that is running right now. */
export function useRecording() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => shown,
  );
}

function pickType() {
  // iPad: AAC in MP4, elsewhere usually Opus in WebM
  return ["audio/mp4", "audio/webm;codecs=opus", "audio/webm"].find((t) => MediaRecorder.isTypeSupported(t)) ?? "";
}

export async function startRecording(notebookId: string, name: string) {
  if (active) return;
  // nobody is to be recorded in secret
  if (isTalking()) throw new Error("Du sprichst gerade mit Freunden. Lege zuerst auf.");
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
    throw new Error("Dieses Gerät kann hier leider nichts aufnehmen.");
  }
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (e) {
    throw new Error(
      (e as DOMException)?.name === "NotAllowedError"
        ? "Meganotes darf das Mikrofon nicht benutzen. Du kannst es in den iPad-Einstellungen erlauben."
        : "Es wurde kein Mikrofon gefunden.",
    );
  }
  if (active) return stream.getTracks().forEach((t) => t.stop()); // tapped twice
  const mimeType = pickType();
  const recorder = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 64000 });
  const rec: Recording = { id: uid(), notebookId, name, startedAt: Date.now(), duration: 0, type: (recorder.mimeType || mimeType || "audio/mp4").split(";")[0] };
  const a: Active = { rec, recorder, stream, n: 0, writes: Promise.resolve() };
  await (await db()).put("audio", rec);
  recorder.ondataavailable = (e) => {
    if (!e.data.size) return;
    const chunk = { id: rec.id, n: a.n++, data: e.data };
    a.writes = a.writes.then(async () => (await db()).put("audioChunks", chunk)).catch(() => {
      a.error = "Die Aufnahme konnte nicht vollständig gespeichert werden. Ist der Speicher voll?";
    });
  };
  // a phone call or another app can take the microphone away
  recorder.onstop = () => void finish(a);
  stream.getAudioTracks()[0].onended = () => recorder.state !== "inactive" && recorder.stop();
  recorder.start(SLICE);
  rec.startedAt = Date.now();
  active = a;
  shown = rec;
  notify();
}

let finished: ((error?: string) => void) | null = null;

export function stopRecording(): Promise<string | undefined> {
  const a = active;
  if (!a) return Promise.resolve(undefined);
  return new Promise((res) => {
    finished = res;
    if (a.recorder.state === "inactive") void finish(a);
    else a.recorder.stop();
  });
}

async function finish(a: Active) {
  if (active !== a) return;
  const duration = Date.now() - a.rec.startedAt;
  a.stream.getTracks().forEach((t) => t.stop());
  active = null;
  shown = null;
  await a.writes;
  try {
    await assemble({ ...a.rec, duration });
  } catch {
    a.error ??= "Die Aufnahme konnte nicht fertig gespeichert werden. Beim nächsten Öffnen des Hefts versuche ich es noch einmal.";
  }
  notify();
  finished?.(a.error);
  finished = null;
}

/** Joins the stored pieces into one file. */
async function assemble(rec: Recording) {
  const d = await db();
  const range = IDBKeyRange.bound([rec.id, 0], [rec.id, Infinity]);
  const chunks = await d.getAll("audioChunks", range);
  const tx = d.transaction(["audio", "audioChunks"], "readwrite");
  if (chunks.length) {
    void tx.objectStore("audio").put({
      ...rec,
      duration: rec.duration || chunks.length * SLICE,
      data: new Blob(chunks.map((c) => c.data), { type: rec.type }),
    });
    void tx.objectStore("audioChunks").delete(range);
  } else void tx.objectStore("audio").delete(rec.id);
  await tx.done;
}

/** All finished recordings of a notebook; rescues those that were cut off. */
export async function listRecordings(notebookId: string): Promise<Recording[]> {
  const d = await db();
  const all = await d.getAllFromIndex("audio", "byNotebook", notebookId);
  for (const r of all) if (!r.data && r.id !== active?.rec.id) await assemble(r).catch(() => {});
  return (await d.getAllFromIndex("audio", "byNotebook", notebookId)).filter((r) => r.data).sort((a, b) => b.startedAt - a.startedAt);
}

export async function renameRecording(r: Recording, name: string) {
  await (await db()).put("audio", { ...r, name });
}

export async function deleteRecording(id: string) {
  await (await db()).delete("audio", id);
}

export function clock(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const p = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${p(Math.floor((s % 3600) / 60))}:${p(s % 60)}` : `${Math.floor(s / 60)}:${p(s % 60)}`;
}
