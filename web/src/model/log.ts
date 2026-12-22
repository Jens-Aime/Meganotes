import { useEffect, useState } from "react";
import { db, onRemoteChanges } from "./db";
import { uid } from "./ids";
import type { Exam, Grade, Lesson, Session, Todo } from "./types";

interface Stores {
  sessions: Session;
  exams: Exam;
  todos: Todo;
  lessons: Lesson;
  grades: Grade;
}
const listeners = new Set<(store: string) => void>();
export const onSaved = (l: (store: string) => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
const changed = (store: string) => listeners.forEach((l) => l(store));

/** All entries of one kind, always up to date (also when another device changes them). */
export function useAll<K extends keyof Stores>(store: K): Stores[K][] | null {
  const [all, setAll] = useState<Stores[K][] | null>(null);
  useEffect(() => {
    let on = true;
    const load = () => void db().then((d) => d.getAll(store)).then((x) => on && setAll(x as Stores[K][]));
    load();
    const mine = (s: string) => s === store && load();
    listeners.add(mine);
    const off = onRemoteChanges((c) => c.some((x) => x.store === store) && load());
    return () => {
      on = false;
      listeners.delete(mine);
      off();
    };
  }, [store]);
  return all;
}

export async function save<K extends keyof Stores>(store: K, value: Stores[K]) {
  await (await db()).put(store, value as never);
  changed(store);
}
/**
 * Changes part of an entry, starting from what is stored right now. What is on screen may be older
 * (another device, a group, a click just before), and must not overwrite the rest.
 */
export async function change<K extends keyof Stores>(store: K, id: string, fn: (now: Stores[K]) => Stores[K]) {
  const tx = (await db()).transaction(store, "readwrite");
  const now = (await tx.store.get(id)) as Stores[K] | undefined;
  const next = now && fn(now);
  const news = !!next && next !== now && JSON.stringify(next) !== JSON.stringify(now);
  if (news) void tx.store.put(next as never);
  await tx.done;
  if (news) changed(store);
}
export async function remove(store: keyof Stores, id: string) {
  await (await db()).delete(store, id);
  changed(store);
}

export const logSession = (s: Omit<Session, "id">) => save("sessions", { id: uid(), ...s });
