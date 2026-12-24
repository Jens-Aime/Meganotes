// Notes every change to the database, so nothing that is saved anywhere in the app can
// be forgotten when syncing. The note is written in the same transaction as the change:
// either both are stored or neither.
//
//   outbox  what has to be sent: { key: "pages/…", v }, v changes with every write
//   bases   what it looked like before the first unsent change (null = new)

export const SYNCED = ["folders", "files", "elements", "audio", "pages", "cards", "ink", "sessions", "exams", "todos", "lessons", "grades", "people", "rooms", "notebooks"] as const;
export type SyncedStore = (typeof SYNCED)[number];
/** written once and never changed, too big to keep twice */
const LARGE = new Set<string>(["files", "audio"]);
const isSynced = (n: string) => (SYNCED as readonly string[]).includes(n);

export const tracker = {
  on: () => false,
  changed: () => {},
};

let count = 0;
const session = Math.random().toString(36).slice(2);
export const nextVersion = () => `${session}.${++count}`;

/** Transactions that name "outbox" themselves (the sync) are left alone. */
export function trackChanges(db: IDBDatabase) {
  const open = db.transaction.bind(db);
  db.transaction = (names, mode, options) => {
    const list = typeof names === "string" ? [names] : [...names];
    if (mode !== "readwrite" || !list.some(isSynced) || list.includes("outbox") || !tracker.on()) return open(names, mode, options);
    const tx = open([...list, "outbox", "bases"], mode, options);
    const store = tx.objectStore.bind(tx);
    // the rest of the app sees the transaction it asked for
    Object.defineProperty(tx, "objectStoreNames", { value: list });
    tx.objectStore = (name) => {
      const s = store(name);
      if (isSynced(name) && !Object.hasOwn(s, "put")) watch(s, store("outbox"), store("bases"));
      return s;
    };
    tx.addEventListener("complete", () => tracker.changed());
    return tx;
  };
}

function watch(s: IDBObjectStore, outbox: IDBObjectStore, bases: IDBObjectStore) {
  const put = s.put.bind(s),
    remove = s.delete.bind(s);
  const note = (id: string) => {
    const key = `${s.name}/${id}`;
    // requests are carried out in order: this still reads the old version
    const known = bases.getKey(key);
    const before = LARGE.has(s.name) ? null : s.get(id);
    (before ?? known).onsuccess = () => {
      if (known.result === undefined) bases.put({ key, base: before?.result ?? null });
    };
    outbox.put({ key, v: nextVersion() });
  };
  s.put = (value, key) => {
    note(value.id);
    return put(value, key);
  };
  s.delete = (id) => {
    if (typeof id === "string") note(id);
    return remove(id);
  };
}
