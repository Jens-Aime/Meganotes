// Notebooks on their way from one person to another. Like synced data they arrive here
// encrypted; the key is part of the link, behind the "#", which browsers never send.
//
//   PUT    /api/share/{id}   leave one. X-Kill: SHA-256 of a secret that can delete it again.
//                            X-Keep: for years instead of days, only for signed-in people
//   GET    /api/share/{id}   fetch it, as often as wanted, for 30 days
//   DELETE /api/share/{id}   X-Kill: that secret
//
// Who may leave something is decided by the caller. Everybody else's notebooks together
// ("guest") only get a part of the disk, so the owner always has room.
import { createHash, randomBytes } from "node:crypto";
import { closeSync, createReadStream, createWriteStream, fsyncSync, mkdirSync, openSync, readdirSync, statfsSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";

const MB = 1024 * 1024;
export const MAX_SHARE = 60 * MB;
const DAY = 86_400_000;
const PATH = /^\/api\/share\/([0-9a-f]{32})$/;
const HEX = /^[0-9a-f]{64}$/;
const error = (status, message) => Object.assign(new Error(message), { status, shown: message });
const FULL = "Der Speicher auf dem Server ist voll.";

export async function openShares(dir, { keepFree = 80 * MB, days = 30, long = 1000, guestMax = 500 * MB, guestFree = 140 * MB, allMax = 1500 * MB } = {}) {
  const { DatabaseSync } = await import("node:sqlite");
  const blobs = join(dir, "shares");
  mkdirSync(blobs, { recursive: true });
  const db = new DatabaseSync(join(dir, "shares.db"));
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS shares (
      id TEXT PRIMARY KEY, file TEXT NOT NULL, size INTEGER NOT NULL,
      until INTEGER NOT NULL, guest INTEGER NOT NULL, kill TEXT NOT NULL
    ) STRICT;
  `);
  const q = {
    get: db.prepare("SELECT file, size, until, kill FROM shares WHERE id = ? AND until > ?"),
    put: db.prepare("INSERT INTO shares (id, file, size, until, guest, kill) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING"),
    drop: db.prepare("DELETE FROM shares WHERE id = ?"),
    old: db.prepare("DELETE FROM shares WHERE until <= ? RETURNING file"),
    files: db.prepare("SELECT file FROM shares"),
    used: db.prepare("SELECT coalesce(sum(size), 0) AS total, coalesce(sum(size * guest), 0) AS guests FROM shares"),
  };
  const remove = (file) => {
    try {
      unlinkSync(join(blobs, file));
    } catch {
      /* already gone */
    }
  };
  const tidy = () => q.old.all(Date.now()).forEach((x) => remove(x.file));
  tidy();
  const known = new Set(q.files.all().map((x) => x.file));
  for (const f of readdirSync(blobs)) if (!known.has(f)) remove(f); // uploads that were cut off
  const timer = setInterval(tidy, DAY / 24).unref();
  /** bytes of uploads that are still running */
  const coming = { total: 0, guests: 0 };

  async function put(req, res, send, id, guest) {
    const keep = !guest && req.headers["x-keep"] === "1";
    const kill = req.headers["x-kill"] ?? "";
    if (!HEX.test(kill)) throw error(400, "Ungültige Anfrage.");
    const announced = Number(req.headers["content-length"]);
    if (announced > MAX_SHARE) throw error(413, "Das Heft ist für einen Link zu groß.");
    tidy();
    if (q.get.get(id, 0)) throw error(409, "Diesen Link gibt es schon.");
    const reserve = Number.isFinite(announced) ? announced : MAX_SHARE;
    const used = q.used.get();
    const disk = statfsSync(dir);
    if (used.total + coming.total + reserve > allMax || disk.bavail * disk.bsize - coming.total - reserve < keepFree + (guest ? guestFree : 0)) throw error(507, FULL);
    if (guest && used.guests + coming.guests + reserve > guestMax) throw error(507, FULL);
    coming.total += reserve;
    if (guest) coming.guests += reserve;
    const file = randomBytes(16).toString("hex");
    const path = join(blobs, file);
    let size = 0,
      stored = false;
    try {
      const limit = new Transform({
        transform(chunk, _enc, done) {
          size += chunk.length;
          done(size > reserve ? error(413, "Das Heft ist für einen Link zu groß.") : null, chunk);
        },
      });
      await pipeline(req, limit, createWriteStream(path, { flags: "wx", mode: 0o600 }));
      if (!size) throw error(400, "Ungültige Anfrage.");
      const fd = openSync(path, "r");
      fsyncSync(fd);
      closeSync(fd);
      const until = Date.now() + (keep ? long : days) * DAY;
      stored = q.put.run(id, file, size, until, guest ? 1 : 0, kill).changes > 0;
      if (!stored) throw error(409, "Diesen Link gibt es schon.");
      send(res, 200, { until });
    } catch (e) {
      throw e.code === "ENOSPC" ? error(507, FULL) : e.status ? e : error(400, "Die Übertragung wurde unterbrochen.");
    } finally {
      if (!stored) remove(file);
      coming.total -= reserve;
      if (guest) coming.guests -= reserve;
    }
  }

  return {
    close: () => (clearInterval(timer), db.close()),
    /** `sender`: null = may only fetch. `fetched` is called before a notebook is delivered. */
    async handle(req, res, url, send, { sender, fetched }) {
      const id = PATH.exec(url.pathname)?.[1];
      if (!id) return send(res, 404, { error: "Nicht gefunden" });
      try {
        if (req.method === "PUT") {
          if (!sender) throw error(401, "Bitte melde dich mit deinem Zugangscode an.");
          return await put(req, res, send, id, sender.guest);
        }
        const s = q.get.get(id, Date.now());
        if (req.method === "GET") {
          if (!s) throw error(404, "Dieser Link ist abgelaufen oder wurde gelöscht.");
          const stream = createReadStream(join(blobs, s.file));
          await new Promise((ok, no) => stream.once("open", ok).once("error", () => no(error(404, "Dieser Link ist abgelaufen oder wurde gelöscht."))));
          fetched();
          res.writeHead(200, { "content-type": "application/octet-stream", "content-length": s.size, "cache-control": "no-store" });
          return await pipeline(stream, res).catch(() => res.destroy());
        }
        if (req.method === "DELETE") {
          const secret = createHash("sha256").update(String(req.headers["x-kill"] ?? "")).digest("hex");
          if (s && secret !== s.kill) throw error(403, "Nicht erlaubt");
          if (s) q.drop.run(id), remove(s.file);
          return send(res, 200, { ok: true });
        }
        send(res, 405, { error: "Nicht erlaubt" });
      } catch (e) {
        if (!e.shown) throw e;
        send(res, e.status, { error: e.shown });
      }
    },
  };
}
