// People who recommend Meganotes. Each of them has a link of their own (…/#von=mia). Whoever
// comes by it is greeted with that name, may get a notebook made by that person and is let in:
// may send notebooks and open rooms, like someone who was sent something by a friend.
//
// For every link it is counted how many came, began and stayed. These are numbers per day and
// nothing else: no address, no device, no cookie, so nobody can be followed.
//
//   GET    /api/partner/{id}              { name, title, heft }, lets the visitor in
//   POST   /api/partner/{id}/{kind}       "visit", "start" or "stay": one more
//   GET    /api/partners                  all of them with their numbers      } only for the owner:
//   PUT    /api/partner/{id}              { name, title, heft, off }          } signed in, with the
//   DELETE /api/partner/{id}                                                  } key in X-Owner
//   GET    /api/about                     { imprint, privacy }: public
//   PUT    /api/about                     the same, by the owner
//
// The first signed-in device that manages something becomes the owner; its own devices share the
// key. Others who know the access code can't change anything here.
import { createHash, timingSafeEqual } from "node:crypto";
import { join } from "node:path";

const DAY = 86_400_000;
const PATH = /^\/api\/partner\/([a-z0-9_.-]{2,30})(?:\/(visit|start|stay))?$/;
const HEFT = /^[0-9A-HJKMNP-TV-Z]{16}$/;
const MOST = 500;
const error = (status, message) => Object.assign(new Error(message), { status, shown: message });
const line = (v, max) => (typeof v === "string" ? v.replace(/[\p{C}\s]+/gu, " ").trim().slice(0, max) : "");
const text = (v) => (typeof v === "string" ? v.replace(/[^\P{C}\n]/gu, "").trim().slice(0, 30_000) : "");
const hash = (s) => createHash("sha256").update(s).digest();

export async function openPartners(dir) {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(join(dir, "partners.db"));
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS partners (id TEXT PRIMARY KEY, name TEXT NOT NULL, title TEXT NOT NULL, heft TEXT NOT NULL, off INTEGER NOT NULL, day INTEGER NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS counts (partner TEXT NOT NULL, kind TEXT NOT NULL, day INTEGER NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (partner, kind, day)) STRICT;
    CREATE TABLE IF NOT EXISTS own (name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
  `);
  const q = {
    get: db.prepare("SELECT * FROM partners WHERE id = ?"),
    all: db.prepare("SELECT * FROM partners ORDER BY day DESC, id"),
    count: db.prepare("SELECT count(*) AS n FROM partners"),
    put: db.prepare("INSERT INTO partners (id, name, title, heft, off, day) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET name = excluded.name, title = excluded.title, heft = excluded.heft, off = excluded.off"),
    drop: db.prepare("DELETE FROM partners WHERE id = ?"),
    forget: db.prepare("DELETE FROM counts WHERE partner = ?"),
    more: db.prepare("INSERT INTO counts (partner, kind, day, n) VALUES (?, ?, ?, 1) ON CONFLICT DO UPDATE SET n = n + 1"),
    numbers: db.prepare("SELECT kind, day, n FROM counts WHERE partner = ? AND day > ? ORDER BY day"),
    sums: db.prepare("SELECT kind, sum(n) AS n FROM counts WHERE partner = ? GROUP BY kind"),
    own: db.prepare("SELECT value FROM own WHERE name = ?"),
    keep: db.prepare("INSERT INTO own (name, value) VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value"),
  };
  const today = () => Math.floor(Date.now() / DAY);

  /** `claim`: whoever is first gets it */
  function owner(req, signedIn, claim) {
    if (!signedIn) throw error(401, "Bitte melde dich mit deinem Zugangscode an.");
    const key = String(req.headers["x-owner"] ?? "");
    if (!/^[\w-]{20,80}$/.test(key)) throw error(400, "Ungültige Anfrage.");
    const have = q.own.get("owner")?.value;
    if (!have && claim) q.keep.run("owner", hash(key).toString("hex"));
    else if (!have || !timingSafeEqual(hash(key), Buffer.from(have, "hex"))) throw error(403, "Das darf nur, wer Meganotes betreibt.");
  }

  return {
    close: () => db.close(),
    async handle(req, res, url, send, { signedIn, known, visited, readBytes, mayCount }) {
      const body = async (max) => {
        try {
          return JSON.parse((await readBytes(req, max)).toString()) ?? {};
        } catch (e) {
          throw e.status ? e : error(400, "Ungültige Anfrage.");
        }
      };
      try {
        if (url.pathname === "/api/about") {
          if (req.method === "GET") return send(res, 200, { imprint: q.own.get("imprint")?.value ?? "", privacy: q.own.get("privacy")?.value ?? "" });
          if (req.method !== "PUT") return send(res, 405, { error: "Nicht erlaubt" });
          owner(req, signedIn, true);
          const v = await body(140_000);
          for (const k of ["imprint", "privacy"]) if (k in v) q.keep.run(k, text(v[k]));
          return send(res, 200, { ok: true });
        }
        if (url.pathname === "/api/partners") {
          if (req.method !== "GET") return send(res, 405, { error: "Nicht erlaubt" });
          owner(req, signedIn, true);
          const list = q.all.all().map(({ id, name, title, heft, off, day }) => ({
            id, name, title, heft, off: !!off, since: day * DAY,
            sums: Object.fromEntries(q.sums.all(id).map((x) => [x.kind, x.n])),
            days: q.numbers.all(id, today() - 30).map((x) => ({ kind: x.kind, day: x.day * DAY, n: x.n })),
          }));
          return send(res, 200, { partners: list });
        }
        const [, id, kind] = PATH.exec(url.pathname) ?? [];
        if (!id) return send(res, 404, { error: "Nicht gefunden" });
        const p = q.get.get(id);
        if (kind) {
          if (req.method !== "POST") return send(res, 405, { error: "Nicht erlaubt" });
          // more than a school class at once is no recommendation any more; nobody has to hear that
          if (p && !p.off && mayCount(`${id}/${kind}`)) q.more.run(id, kind, today());
          return send(res, 200, { ok: true });
        }
        if (req.method === "GET") {
          if (!p || p.off) throw error(404, "Diese Empfehlung gibt es nicht mehr.");
          if (!known) visited();
          return send(res, 200, { name: p.name, title: p.title, heft: p.heft });
        }
        if (req.method === "PUT") {
          owner(req, signedIn, true);
          const v = await body(4096);
          const [name, heft] = [line(v.name, 40), String(v.heft ?? "")];
          if (!name || (heft && !HEFT.test(heft))) throw error(400, "Ungültige Anfrage.");
          if (!p && q.count.get().n >= MOST) throw error(507, "Das sind zu viele Links.");
          q.put.run(id, name, line(v.title, 80), heft, v.off ? 1 : 0, today());
          return send(res, 200, { ok: true });
        }
        if (req.method === "DELETE") {
          owner(req, signedIn, false);
          q.drop.run(id);
          q.forget.run(id);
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
