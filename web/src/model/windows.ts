// The app can be open in several windows or tabs at once. Each tells the others what it
// has written, and there it is merged like a change from another device.
import type { RemoteChange } from "./db";
import type { Rec } from "../sync/merge";

const TOLD = new Set(["pages", "notebooks", "folders", "elements", "cards", "sessions", "exams", "todos", "lessons", "grades", "people"]);

type Message = "hello" | "here" | "bye" | { changes: RemoteChange[] };
const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("meganotes-windows");
const say = (m: Message) => channel?.postMessage(m);
/** nothing is copied or sent as long as this is the only window */
let others = false;

/** `take` gets what another window has written. */
export function watchWindows(take: (c: RemoteChange[]) => void) {
  if (!channel) return;
  channel.onmessage = ({ data }: MessageEvent<Message>) => {
    if (data === "bye") {
      others = false;
      say("hello"); // is there still another one?
    } else {
      others = true;
      if (data === "hello") say("here");
      else if (data !== "here") take(data.changes);
    }
  };
  window.addEventListener("pagehide", () => say("bye"));
  window.addEventListener("pageshow", () => say("hello"));
  say("hello");
}

export function tellWindows(db: IDBDatabase) {
  const open = db.transaction.bind(db);
  db.transaction = (names, mode, options) => {
    const tx = open(names, mode, options);
    const list = typeof names === "string" ? [names] : [...names];
    if (mode !== "readwrite" || !others || !list.some((n) => TOLD.has(n))) return tx;
    const changes = new Map<string, RemoteChange>();
    const seen = new WeakSet<IDBObjectStore>();
    const store = tx.objectStore.bind(tx);
    tx.objectStore = (name) => {
      const s = store(name);
      if (!TOLD.has(name) || seen.has(s)) return s;
      seen.add(s);
      const put = s.put.bind(s),
        remove = s.delete.bind(s);
      const note = (id: string, after?: Rec) => {
        const known = changes.get(`${name}/${id}`);
        if (known) return void (known.after = after);
        const c: RemoteChange = { store: name, id, after };
        changes.set(`${name}/${id}`, c);
        // requests are carried out in order: this still reads the old version
        const old = s.get(id);
        old.onsuccess = () => void (c.before = old.result);
      };
      s.put = (value, key) => {
        note(value.id, value);
        return put(value, key);
      };
      s.delete = (id) => {
        if (typeof id === "string") note(id);
        return remove(id);
      };
      return s;
    };
    tx.addEventListener("complete", () => changes.size && say({ changes: [...changes.values()] }));
    return tx;
  };
}
