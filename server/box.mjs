// Letterboxes: how a friend's notebook finds the right device without anybody having an
// account. The name of a box is made from a code that only friends know (they scanned it).
// Knowing the name is enough to drop a note in; reading takes a second secret that never
// leaves the owner's device. The notes themselves are encrypted, see friends.ts.
//
//   GET    /api/box/{id}      without X-Read: is there one? (knocking)
//                             with X-Read: its notes and how long ago they came (age, ms)
//   PUT    /api/box/{id}      set it up. X-Read: SHA-256 of the reading secret
//   POST   /api/box/{id}      drop a note in. X-Slot: takes the place of the earlier note with
//                             the same number, so news that only count once don't pile up
//   DELETE /api/box/{id}/{n}  throw a note away (X-Read)
//   DELETE /api/box/{id}      give the box up (X-Read)
//
// A box can have a user name nobody else can take. It leads to a public key and nothing
// else: neither the box nor its code is told to somebody who only knows (or guesses) a name.
//   GET    /api/name/{name}   the public key for writing to that person
//   POST   /api/name/{name}   ask to become friends, encrypted for that key
//   PUT    /api/name/{name}   take the name for a box (X-Box, X-Read); body: the public key
//
// People without an access code may set up a box, too, so friends can find each other; such
// a box is a guest's. Knowing it opens nothing, and guests can only take up part of the space.
import { createHash, timingSafeEqual } from "node:crypto";
import { join } from "node:path";

const DAY = 86_400_000;
const MAX_NOTE = 4096;
const MAX_NOTES = 100;
const MAX_BOXES = 100_000;
const MAX_ALL = 20_000; // 80 MB
const GUEST_BOXES = 40_000;
const GUEST_NOTES = 8000;
const MAX_ASKING = 20;
const PATH = /^\/api\/box\/([0-9a-f]{32})(?:\/(\d{1,15}))?$/;
const NAME_PATH = /^\/api\/name\/([a-z0-9_.]{1,40})$/;
/** Too short to be mistaken for the code of a notebook (16) or a room (20). */
const NAME = /^(?!.*\.\.)[a-z0-9_][a-z0-9_.]{1,13}[a-z0-9_]$/;
/** Names that would look like they came from us. */
const RESERVED = /^(mega_?notes.*|admin.*|administrator|support.*|hilfe|help|info|kontakt|contact|system|server|service|team|root|moderator|mod|offiziell|official|security|sicherheit|datenschutz|impressum|api|www|null|undefined|goodnotes.*|anthropic|claude)$/;
/** An uncompressed point on P-256 */
const KEY_LENGTH = 65;
/** A name that was given up stays empty for a while, so nobody can pose as its old owner. */
const REST = 180;
const ID = /^[0-9a-f]{32}$/;
const SLOT = /^[0-9a-f]{32}$/;
const HEX = /^[0-9a-f]{64}$/;
const error = (status, message) => Object.assign(new Error(message), { status, shown: message });

export async function openBoxes(dir, { days = 30, idle = 400, guestIdle = 90 } = {}) {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(join(dir, "boxes.db"));
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS boxes (id TEXT PRIMARY KEY, read TEXT NOT NULL, day INTEGER NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS notes (n INTEGER PRIMARY KEY AUTOINCREMENT, box TEXT NOT NULL, body BLOB NOT NULL, at INTEGER NOT NULL) STRICT;
    CREATE INDEX IF NOT EXISTS by_box ON notes (box, n);
    CREATE INDEX IF NOT EXISTS by_age ON notes (at);
    CREATE TABLE IF NOT EXISTS names (name TEXT PRIMARY KEY, box TEXT NOT NULL, key BLOB NOT NULL, day INTEGER NOT NULL, given_up INTEGER) STRICT;
    CREATE INDEX IF NOT EXISTS name_of ON names (box);
  `);
  const add = (table, column) => db.prepare(`SELECT count(*) AS n FROM pragma_table_info('${table}') WHERE name = '${column}'`).get().n || db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} INTEGER NOT NULL DEFAULT 0`);
  add("boxes", "guest");
  add("notes", "guest");
  add("notes", "asking");
  if (!db.prepare("SELECT count(*) AS n FROM pragma_table_info('notes') WHERE name = 'slot'").get().n) db.exec("ALTER TABLE notes ADD COLUMN slot TEXT");
  const q = {
    box: db.prepare("SELECT read, day, guest FROM boxes WHERE id = ?"),
    boxes: db.prepare("SELECT count(*) AS n, coalesce(sum(guest), 0) AS guests FROM boxes"),
    add: db.prepare("INSERT INTO boxes (id, read, day, guest) VALUES (?, ?, ?, ?)"),
    welcome: db.prepare("UPDATE boxes SET guest = 0 WHERE id = ?"),
    used: db.prepare("UPDATE boxes SET day = ? WHERE id = ?"),
    drop: db.prepare("DELETE FROM boxes WHERE id = ?"),
    notes: db.prepare("SELECT n, body, at FROM notes WHERE box = ? ORDER BY n"),
    all: db.prepare("SELECT count(*) AS n, coalesce(sum(guest), 0) AS guests FROM notes"),
    count: db.prepare("SELECT count(*) AS n, coalesce(sum(asking), 0) AS asking FROM notes WHERE box = ?"),
    put: db.prepare("INSERT INTO notes (box, body, at, guest, asking, slot) VALUES (?, ?, ?, ?, ?, ?)"),
    slot: db.prepare("SELECT 1 FROM notes WHERE box = ? AND slot = ?"),
    replaced: db.prepare("DELETE FROM notes WHERE box = ? AND slot = ?"),
    take: db.prepare("DELETE FROM notes WHERE box = ? AND n = ?"),
    empty: db.prepare("DELETE FROM notes WHERE box = ?"),
    old: db.prepare("DELETE FROM notes WHERE at <= ?"),
    idle: db.prepare("DELETE FROM boxes WHERE day < ? OR (guest = 1 AND day < ?)"),
    name: db.prepare("SELECT box, key, given_up FROM names WHERE name = ?"),
    named: db.prepare("SELECT name FROM names WHERE box = ? AND given_up IS NULL"),
    giveUp: db.prepare("UPDATE names SET given_up = ? WHERE box = ? AND given_up IS NULL AND name <> ?"),
    take_name: db.prepare("INSERT INTO names (name, box, key, day, given_up) VALUES (?, ?, ?, ?, NULL) ON CONFLICT DO UPDATE SET box = excluded.box, key = excluded.key, day = excluded.day, given_up = NULL"),
    orphans: db.prepare("UPDATE names SET given_up = ? WHERE given_up IS NULL AND box NOT IN (SELECT id FROM boxes)"),
    rested: db.prepare("DELETE FROM names WHERE given_up < ?"),
  };
  const today = () => Math.floor(Date.now() / DAY);
  const tidy = () => {
    q.old.run(Date.now() - days * DAY);
    q.idle.run(today() - idle, today() - guestIdle);
    q.orphans.run(today());
    q.rested.run(today() - REST);
  };
  tidy();
  const timer = setInterval(tidy, DAY / 4).unref();

  const owns = (box, key) => !!box && timingSafeEqual(createHash("sha256").update(key).digest(), Buffer.from(box.read, "hex"));
  /** Puts a note into a box, if there is room for it. */
  const drop = (id, body, known, asking = false, slot = null) => {
    if (!body.length || (slot && !SLOT.test(slot))) throw error(400, "Ungültige Anfrage.");
    if (slot) q.replaced.run(id, slot);
    const here = q.count.get(id),
      all = q.all.get();
    if (here.n >= MAX_NOTES || (asking && here.asking >= MAX_ASKING)) throw error(507, asking ? "Diese Person hat gerade zu viele Anfragen." : "Dort liegen schon zu viele Hefte.");
    if (all.n >= MAX_ALL || (!known && all.guests >= GUEST_NOTES)) throw error(507, "Der Speicher auf dem Server ist voll.");
    q.put.run(id, body, Date.now(), known ? 0 : 1, asking ? 1 : 0, slot);
  };

  /** /api/name/…, see above */
  async function byName(req, res, url, send, { known, readBytes, mayAsk, mayLook, mayName }) {
    const name = NAME_PATH.exec(url.pathname)?.[1];
    if (!name) return send(res, 404, { error: "Nicht gefunden" });
    if (req.method === "PUT") {
      const id = String(req.headers["x-box"] ?? "");
      if (!owns(ID.test(id) ? q.box.get(id) : null, String(req.headers["x-read"] ?? ""))) throw error(403, "Nicht erlaubt");
      if (!NAME.test(name)) throw error(400, "3 bis 15 Zeichen: Buchstaben, Zahlen, Punkt und _.");
      if (RESERVED.test(name)) throw error(409, "Dieser Name ist vergeben.");
      const key = await readBytes(req, 256);
      if (key.length !== KEY_LENGTH || key[0] !== 4) throw error(400, "Ungültige Anfrage.");
      const has = q.name.get(name);
      // also one's own former name comes back this way
      if (has && has.box !== id) throw error(409, "Dieser Name ist vergeben.");
      if (!has && !mayName()) throw error(429, "Bitte versuch es später noch einmal.");
      db.exec("BEGIN");
      try {
        q.giveUp.run(today(), id, name);
        q.take_name.run(name, id, key, today());
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
      return send(res, 200, { ok: true });
    }
    if (req.method !== "GET" && req.method !== "POST") return send(res, 405, { error: "Nicht erlaubt" });
    if (!(req.method === "GET" ? mayLook() : mayAsk())) throw error(429, "Das waren viele Versuche. Bitte warte ein paar Minuten.");
    const to = q.name.get(name);
    if (!to || to.given_up !== null || !q.box.get(to.box)) throw error(404, "Diesen Namen gibt es nicht.");
    if (req.method === "GET") return send(res, 200, { key: Buffer.from(to.key).toString("base64") });
    drop(to.box, await readBytes(req, 1500), known, true);
    send(res, 200, { ok: true });
  }

  return {
    async handleName(req, res, url, send, options) {
      try {
        await byName(req, res, url, send, options);
      } catch (e) {
        if (!e.shown) throw e;
        send(res, e.status, { error: e.shown });
      }
    },
    close: () => (clearInterval(timer), db.close()),
    /** `known`: someone who was let in; guests have less room. `visited` is called when someone knows a box. */
    async handle(req, res, url, send, { known, visited, readBytes, mayAdd, mayDrop }) {
      const m = PATH.exec(url.pathname);
      if (!m) return send(res, 404, { error: "Nicht gefunden" });
      const [, id, n] = m;
      try {
        const box = q.box.get(id);
        const key = String(req.headers["x-read"] ?? "");
        if (!n && req.method === "PUT") {
          if (!HEX.test(key)) throw error(400, "Ungültige Anfrage.");
          if (box && box.read !== key) throw error(409, "Vergeben.");
          const full = !box && q.boxes.get();
          if (full && (full.n >= MAX_BOXES || (!known && full.guests >= GUEST_BOXES))) throw error(507, "Der Speicher auf dem Server ist voll.");
          if (!box && !mayAdd()) throw error(429, "Bitte versuch es später noch einmal.");
          if (!box) q.add.run(id, key, today(), known ? 0 : 1);
          return send(res, 200, { ok: true });
        }
        if (!box) throw error(404, "Diese Person ist nicht mehr erreichbar.");
        if (!n && req.method === "GET" && !key) {
          if (!box.guest) visited();
          return send(res, 200, { ok: true });
        }
        if (!n && req.method === "POST") {
          const slot = req.headers["x-slot"] ?? null;
          // what only takes the place of an earlier note needs no room and may come more often
          if (!mayDrop(!!slot && SLOT.test(slot) && !!q.slot.get(id, slot))) throw error(429, "Bitte versuch es später noch einmal.");
          drop(id, await readBytes(req, MAX_NOTE), known, false, slot);
          return send(res, 200, { ok: true });
        }
        if (!["GET", "DELETE"].includes(req.method) || (n && req.method === "GET")) return send(res, 405, { error: "Nicht erlaubt" });
        if (!owns(box, key)) throw error(403, "Nicht erlaubt");
        if (req.method === "GET") {
          if (box.day !== today()) q.used.run(today(), id);
          if (box.guest && known) q.welcome.run(id); // has been let in meanwhile
          return send(res, 200, { notes: q.notes.all(id).map((x) => ({ n: x.n, age: Math.max(0, Date.now() - x.at), body: Buffer.from(x.body).toString("base64") })), name: q.named.get(id)?.name ?? null });
        }
        if (n) q.take.run(id, Number(n));
        else q.empty.run(id), q.giveUp.run(today(), id, ""), q.drop.run(id);
        send(res, 200, { ok: true });
      } catch (e) {
        if (!e.shown) throw e;
        send(res, e.status, { error: e.shown });
      }
    },
  };
}
