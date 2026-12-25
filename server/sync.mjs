// Storage for keeping several devices in step.
//
// Devices encrypt everything before sending it, with a key this server never sees.
// What arrives here are packets with meaningless names: enough to say which ones are
// new, useless to anyone who gets hold of the disk.
//
//   POST   /api/sync/{vault}          create it
//   GET    /api/sync/{vault}?since=N  names of all packets changed after revision N
//   DELETE /api/sync/{vault}          delete everything
//   GET    /api/sync/{vault}/{name}   one packet
//   PUT    /api/sync/{vault}/{name}   write it. X-Base: the revision the change is based on;
//                                     409 if there is a newer one. X-Deleted: 1 removes it.
import { randomBytes } from "node:crypto";
import { closeSync, createReadStream, createWriteStream, fsyncSync, mkdirSync, openSync, readdirSync, statfsSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";

export const MAX_PACKET = 9 * 1024 * 1024;
const MAX_VAULTS = 20;
const MAX_NAMES = 300_000;
const PATH = /^([0-9a-f]{32})(?:\/([cr][0-9a-f]{32}))?$/;
const error = (status, message) => Object.assign(new Error(message), { status, shown: message });

/** `maxBytes`: per vault, `allMax`: all together. `changed` is called after every write. */
export async function openStore(dir, { keepFree = 80 * 1024 * 1024, base = "/api/sync/", maxVaults = MAX_VAULTS, maxBytes = Infinity, allMax = Infinity, changed = () => {} } = {}) {
  const { DatabaseSync } = await import("node:sqlite");
  const blobs = join(dir, "packets");
  mkdirSync(blobs, { recursive: true });
  const db = new DatabaseSync(join(dir, "index.db"));
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    CREATE TABLE IF NOT EXISTS vaults (id TEXT PRIMARY KEY, rev INTEGER NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS packets (
      vault TEXT NOT NULL, name TEXT NOT NULL, rev INTEGER NOT NULL, size INTEGER NOT NULL,
      file TEXT, PRIMARY KEY (vault, name)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS by_rev ON packets (vault, rev);
  `);
  const q = {
    vault: db.prepare("SELECT rev FROM vaults WHERE id = ?"),
    vaults: db.prepare("SELECT count(*) AS n FROM vaults"),
    create: db.prepare("INSERT OR IGNORE INTO vaults (id, rev) VALUES (?, 0)"),
    drop: db.prepare("DELETE FROM vaults WHERE id = ?"),
    bump: db.prepare("UPDATE vaults SET rev = rev + 1 WHERE id = ? RETURNING rev"),
    since: db.prepare("SELECT name AS n, rev AS r, size AS s, file IS NULL AS d FROM packets WHERE vault = ? AND rev > ? ORDER BY rev"),
    count: db.prepare("SELECT count(*) AS n FROM packets WHERE vault = ?"),
    bytes: db.prepare("SELECT coalesce(sum(size), 0) AS n FROM packets WHERE vault = ?"),
    get: db.prepare("SELECT rev, size, file FROM packets WHERE vault = ? AND name = ?"),
    put: db.prepare("INSERT INTO packets (vault, name, rev, size, file) VALUES (?, ?, ?, ?, ?) ON CONFLICT (vault, name) DO UPDATE SET rev = excluded.rev, size = excluded.size, file = excluded.file"),
    files: db.prepare("SELECT file FROM packets WHERE vault = ? AND file IS NOT NULL"),
    all: db.prepare("SELECT coalesce(sum(size), 0) AS n FROM packets"),
    empty: db.prepare("SELECT 1 FROM packets WHERE vault = ? LIMIT 1"),
    allFiles: db.prepare("SELECT file FROM packets WHERE file IS NOT NULL"),
    clear: db.prepare("DELETE FROM packets WHERE vault = ?"),
  };
  const remove = (file) => {
    try {
      if (file) unlinkSync(join(blobs, file));
    } catch {
      /* already gone */
    }
  };
  // left over from uploads that were cut off
  const known = new Set(q.allFiles.all().map((x) => x.file));
  for (const f of readdirSync(blobs)) if (!known.has(f)) remove(f);

  /** bytes in all packets, and in uploads that are still running */
  let used = q.all.get().n,
    coming = 0;

  const transaction = (fn) => {
    db.exec("BEGIN IMMEDIATE");
    try {
      const r = fn();
      db.exec("COMMIT");
      return r;
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  };
  const full = (more) => {
    const s = statfsSync(dir);
    return used + coming + more > allMax || s.bavail * s.bsize - coming - more < keepFree;
  };

  async function put(req, res, send, vault, name, small) {
    if (!/^\d{1,15}$/.test(req.headers["x-base"] ?? "")) throw error(400, "X-Base fehlt.");
    const known = Number(req.headers["x-base"]);
    const check = () => {
      if (!q.vault.get(vault)) throw error(404, "Unbekannter Abgleich.");
      const now = q.get.get(vault, name);
      if ((now?.rev ?? 0) === known) return now;
      throw Object.assign(error(409, "Inzwischen geändert."), { data: { rev: now?.rev ?? 0, size: now?.size ?? 0, deleted: !!now && !now.file } });
    };
    const before = check();
    if (small && !before && q.count.get(vault).n >= small.names) throw error(507, "Zu viele Einträge auf dem Server.");
    const gone = req.headers["x-deleted"] === "1";
    let file = null,
      size = 0;
    if (!gone) {
      if (Number(req.headers["content-length"] ?? 0) > MAX_PACKET) throw error(413, "Das Paket ist zu groß.");
      const announced = Number(req.headers["content-length"] ?? MAX_PACKET);
      if (full(announced)) throw error(507, "Der Speicher auf dem Server ist voll.");
      const most = small?.bytes ?? maxBytes;
      if (most < Infinity && q.bytes.get(vault).n - (before?.size ?? 0) + announced > most) throw error(507, "Dieses gemeinsame Heft ist zu groß.");
      if (!before && q.count.get(vault).n >= MAX_NAMES) throw error(507, "Zu viele Einträge auf dem Server.");
      file = randomBytes(16).toString("hex");
      const path = join(blobs, file);
      coming += announced;
      try {
        const limit = new Transform({
          transform(chunk, _enc, done) {
            size += chunk.length;
            done(size > MAX_PACKET ? error(413, "Das Paket ist zu groß.") : null, chunk);
          },
        });
        await pipeline(req, limit, createWriteStream(path, { flags: "wx", mode: 0o600 }));
        // really on the disk before a device is told that it is safe
        const fd = openSync(path, "r");
        fsyncSync(fd);
        closeSync(fd);
      } catch (e) {
        remove(file);
        throw e.code === "ENOSPC" ? error(507, "Der Speicher auf dem Server ist voll.") : e.status ? e : error(400, "Die Übertragung wurde unterbrochen.");
      } finally {
        coming -= announced;
      }
    }
    let old, rev, freed;
    try {
      rev = transaction(() => {
        const now = check(); // another device may have been faster during the upload
        old = now?.file;
        freed = now?.size ?? 0;
        const r = q.bump.get(vault).rev;
        q.put.run(vault, name, r, size, file);
        return r;
      });
    } catch (e) {
      remove(file);
      throw e;
    }
    used += size - freed;
    remove(old);
    changed(vault, rev, req);
    send(res, 200, { rev });
  }

  const drop = (vault) => {
    const files = q.files.all(vault);
    used -= q.bytes.get(vault).n;
    transaction(() => (q.clear.run(vault), q.drop.run(vault)));
    files.forEach((f) => remove(f.file));
  };

  return {
    drop,
    create: (vault) => void q.create.run(vault),
    count: () => q.vaults.get().n,
    isEmpty: (vault) => !q.empty.get(vault),
    close: () => db.close(),
    /** Handles a request; the caller has already checked who is asking. `small`: { bytes, names }, if this one may hold less than others. */
    async handle(req, res, url, send, small) {
      const m = url.pathname.startsWith(base) ? PATH.exec(url.pathname.slice(base.length)) : null;
      if (!m) return send(res, 404, { error: "Nicht gefunden" });
      const [, vault, name] = m;
      try {
        if (!name && req.method === "POST") {
          if (!q.vault.get(vault) && q.vaults.get().n >= maxVaults) throw error(507, "Zu viele Abgleiche auf dem Server.");
          q.create.run(vault);
          return send(res, 200, { ok: true });
        }
        if (name && req.method === "PUT") return await put(req, res, send, vault, name, small);
        const v = q.vault.get(vault);
        if (!v) throw error(404, "Unbekannter Abgleich.");
        if (!name && req.method === "GET") {
          const since = Number(url.searchParams.get("since") ?? 0);
          if (!Number.isSafeInteger(since) || since < 0) throw error(400, "Ungültige Anfrage.");
          return send(res, 200, { rev: v.rev, items: q.since.all(vault, since) });
        }
        if (!name && req.method === "DELETE") {
          drop(vault);
          return send(res, 200, { ok: true });
        }
        if (name && req.method === "GET") {
          const p = q.get.get(vault, name);
          if (!p?.file) throw error(404, "Nicht mehr vorhanden.");
          const stream = createReadStream(join(blobs, p.file));
          // open first: the packet may be replaced right now
          await new Promise((ok, no) => stream.once("open", ok).once("error", () => no(error(404, "Nicht mehr vorhanden."))));
          res.writeHead(200, { "content-type": "application/octet-stream", "content-length": p.size, "cache-control": "no-store", "x-rev": p.rev });
          return await pipeline(stream, res).catch(() => res.destroy());
        }
        send(res, 405, { error: "Nicht erlaubt" });
      } catch (e) {
        if (!e.shown) throw e;
        send(res, e.status, { error: e.shown, ...e.data });
      }
    },
  };
}
