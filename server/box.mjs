// Letterboxes: how a friend's notebook finds the right device without anybody having an
// account. The name of a box is made from a code that only friends know (they scanned it).
// Knowing the name is enough to drop a note in; reading takes a second secret that never
// leaves the owner's device. The notes themselves are encrypted, see friends.ts.
//
//   GET    /api/box/{id}      without X-Read: is there one? (knocking)
//                             with X-Read: its notes
//   PUT    /api/box/{id}      set it up. X-Read: SHA-256 of the reading secret
//   POST   /api/box/{id}      drop a note in
//   DELETE /api/box/{id}/{n}  throw a note away (X-Read)
//   DELETE /api/box/{id}      give the box up (X-Read)
import { createHash, timingSafeEqual } from "node:crypto";
import { join } from "node:path";

const DAY = 86_400_000;
const MAX_NOTE = 4096;
const MAX_NOTES = 100;
const MAX_BOXES = 100_000;
const MAX_ALL = 20_000; // 80 MB
const PATH = /^\/api\/box\/([0-9a-f]{32})(?:\/(\d{1,15}))?$/;
const HEX = /^[0-9a-f]{64}$/;
const error = (status, message) => Object.assign(new Error(message), { status, shown: message });

export async function openBoxes(dir, { days = 30, idle = 400 } = {}) {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(join(dir, "boxes.db"));
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS boxes (id TEXT PRIMARY KEY, read TEXT NOT NULL, day INTEGER NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS notes (n INTEGER PRIMARY KEY AUTOINCREMENT, box TEXT NOT NULL, body BLOB NOT NULL, at INTEGER NOT NULL) STRICT;
    CREATE INDEX IF NOT EXISTS by_box ON notes (box, n);
    CREATE INDEX IF NOT EXISTS by_age ON notes (at);
  `);
  const q = {
    box: db.prepare("SELECT read, day FROM boxes WHERE id = ?"),
    boxes: db.prepare("SELECT count(*) AS n FROM boxes"),
    add: db.prepare("INSERT INTO boxes (id, read, day) VALUES (?, ?, ?)"),
    used: db.prepare("UPDATE boxes SET day = ? WHERE id = ?"),
    drop: db.prepare("DELETE FROM boxes WHERE id = ?"),
    notes: db.prepare("SELECT n, body FROM notes WHERE box = ? ORDER BY n"),
    all: db.prepare("SELECT count(*) AS n FROM notes"),
    count: db.prepare("SELECT count(*) AS n FROM notes WHERE box = ?"),
    put: db.prepare("INSERT INTO notes (box, body, at) VALUES (?, ?, ?)"),
    take: db.prepare("DELETE FROM notes WHERE box = ? AND n = ?"),
    empty: db.prepare("DELETE FROM notes WHERE box = ?"),
    old: db.prepare("DELETE FROM notes WHERE at <= ?"),
    idle: db.prepare("DELETE FROM boxes WHERE day < ?"),
  };
  const today = () => Math.floor(Date.now() / DAY);
  const tidy = () => {
    q.old.run(Date.now() - days * DAY);
    q.idle.run(today() - idle);
  };
  tidy();
  const timer = setInterval(tidy, DAY / 4).unref();

  return {
    close: () => (clearInterval(timer), db.close()),
    /** `known`: may set up a box and drop notes. `visited` is called when someone knows a box. */
    async handle(req, res, url, send, { known, visited, readBytes, mayAdd, mayDrop }) {
      const m = PATH.exec(url.pathname);
      if (!m) return send(res, 404, { error: "Nicht gefunden" });
      const [, id, n] = m;
      try {
        const box = q.box.get(id);
        const key = String(req.headers["x-read"] ?? "");
        if (!n && req.method === "PUT") {
          if (!known) throw error(401, "Bitte melde dich mit deinem Zugangscode an.");
          if (!HEX.test(key)) throw error(400, "Ungültige Anfrage.");
          if (box && box.read !== key) throw error(409, "Vergeben.");
          if (!box && q.boxes.get().n >= MAX_BOXES) throw error(507, "Der Speicher auf dem Server ist voll.");
          if (!box && !mayAdd()) throw error(429, "Bitte versuch es später noch einmal.");
          if (!box) q.add.run(id, key, today());
          return send(res, 200, { ok: true });
        }
        if (!box) throw error(404, "Diese Person ist nicht mehr erreichbar.");
        if (!n && req.method === "GET" && !key) {
          visited();
          return send(res, 200, { ok: true });
        }
        if (!n && req.method === "POST") {
          if (!known) throw error(401, "Bitte melde dich mit deinem Zugangscode an.");
          if (!mayDrop()) throw error(429, "Bitte versuch es später noch einmal.");
          const body = await readBytes(req, MAX_NOTE);
          if (!body.length) throw error(400, "Ungültige Anfrage.");
          if (q.count.get(id).n >= MAX_NOTES) throw error(507, "Dort liegen schon zu viele Hefte.");
          if (q.all.get().n >= MAX_ALL) throw error(507, "Der Speicher auf dem Server ist voll.");
          q.put.run(id, body, Date.now());
          return send(res, 200, { ok: true });
        }
        if (!["GET", "DELETE"].includes(req.method) || (n && req.method === "GET")) return send(res, 405, { error: "Nicht erlaubt" });
        if (!timingSafeEqual(createHash("sha256").update(key).digest(), Buffer.from(box.read, "hex"))) throw error(403, "Nicht erlaubt");
        if (req.method === "GET") {
          if (box.day !== today()) q.used.run(today(), id);
          return send(res, 200, { notes: q.notes.all(id).map((x) => ({ n: x.n, body: Buffer.from(x.body).toString("base64") })) });
        }
        if (n) q.take.run(id, Number(n));
        else q.empty.run(id), q.drop.run(id);
        send(res, 200, { ok: true });
      } catch (e) {
        if (!e.shown) throw e;
        send(res, e.status, { error: e.shown });
      }
    },
  };
}
