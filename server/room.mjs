// Shared notebooks: several people work on the same one. The contents are kept like those
// of the device sync (sync.mjs): encrypted packets with meaningless names and revisions.
// The name of a room is made from its code; whoever knows it is a member. On top of that
// there is a live line, so members see each other's strokes and who is there.
//
//   POST   /api/room/{id}         set it up. X-Kill: SHA-256 of the secret for ending it
//                                 X-Small: 1, a room for learning together: open to everybody
//   DELETE /api/room/{id}         end it. X-Kill: the secret
//   GET    /api/room/{id}?since=N, GET/PUT /api/room/{id}/{name}   as in sync.mjs
//   GET    /api/room/live?client=…&rooms={id},{id}   events, all beginning with the id:
//          "rev" (something was stored), "say" (from a member), "end"
//   POST   /api/room/{id}/live    passes an encrypted message on to everybody else
//   GET    /api/room/{id}/push    the public key for subscribing (see push.mjs)
//   PUT    /api/room/{id}/push    { member, endpoint, keys }: wants messages when the app is closed
//   DELETE /api/room/{id}/push    { endpoint }: no longer
//   POST   /api/room/{id}/ring    { member, kind }: tells those who are not there
//
// People without an access code can set up small rooms. Such a room holds a name and passes
// signs on, but has no space for a notebook, and knowing it lets nobody in anywhere else.
import { createHash, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { cleanSubscription, deviceOf, newKeys, openPush } from "./push.mjs";
import { openStore } from "./sync.mjs";

const DAY = 86_400_000;
const PATH = /^\/api\/room\/([0-9a-f]{32})(\/live|\/push|\/ring)?$/;
const ROOM = /^[0-9a-f]{32}$/;
const HEX = /^[0-9a-f]{64}$/;
const CLIENT = /^[\w-]{8,40}$/;
const MAX_SAY = 64 * 1024;
const MAX_LINES = 400;
const LINES_PER_NETWORK = 120; // a whole school may have the same address
const MAX_WAITING = 256 * 1024;
const MAX_LISTEN = 30;
const PER_ROOM = 60;
/** what a member said last is repeated to people who come later */
const FRESH = 40_000;
/** what a guest's room can hold: its name, nothing more */
const SMALL = { bytes: 16 * 1024, names: 8 };
const SMALL_SAY = 8 * 1024;
/** lines guests can take, so there are always some left for the others */
const GUEST_LINES = 250;
const DEVICES_PER_ROOM = 120;
/** at most one message per device and room in this time */
const QUIET = { wrote: 45 * 60_000, joined: 60_000 };
const error = (status, message) => Object.assign(new Error(message), { status, shown: message });

/** Guests can open rooms, too: `keepFree` leaves room on the disk for the owner's own sync. */
export async function openRooms(dir, { keepFree = 220 * 1024 * 1024, allMax = 2000 * 1024 * 1024, idle = 400, maxBytes = 300 * 1024 * 1024, maxRooms = 3000, maxGuests = 1500, guestIdle = 90, contact = "https://meganotes.fly.dev", post } = {}) {
  const { DatabaseSync } = await import("node:sqlite");
  const home = join(dir, "rooms");
  mkdirSync(home, { recursive: true });
  const db = new DatabaseSync(join(home, "rooms.db"));
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS rooms (id TEXT PRIMARY KEY, kill TEXT NOT NULL, day INTEGER NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS devices (room TEXT NOT NULL, device TEXT NOT NULL, member TEXT NOT NULL, endpoint TEXT NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL, rung INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (room, device)) STRICT;
    CREATE TABLE IF NOT EXISTS own (name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
  `);
  if (!db.prepare("SELECT count(*) AS n FROM pragma_table_info('rooms') WHERE name = 'guest'").get().n) db.exec("ALTER TABLE rooms ADD COLUMN guest INTEGER NOT NULL DEFAULT 0");
  db.prepare("INSERT OR IGNORE INTO own (name, value) VALUES ('push', ?)").run(JSON.stringify(newKeys()));
  const push = openPush(JSON.parse(db.prepare("SELECT value FROM own WHERE name = 'push'").get().value), contact, post);
  const q = {
    get: db.prepare("SELECT kill, day, guest FROM rooms WHERE id = ?"),
    count: db.prepare("SELECT count(*) AS n, coalesce(sum(guest), 0) AS guests FROM rooms"),
    add: db.prepare("INSERT INTO rooms (id, kill, day, guest) VALUES (?, ?, ?, ?)"),
    used: db.prepare("UPDATE rooms SET day = ? WHERE id = ?"),
    drop: db.prepare("DELETE FROM rooms WHERE id = ?"),
    devices: db.prepare("SELECT * FROM devices WHERE room = ?"),
    subscribe: db.prepare("INSERT INTO devices (room, device, member, endpoint, p256dh, auth) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET member = excluded.member, p256dh = excluded.p256dh, auth = excluded.auth"),
    unsubscribe: db.prepare("DELETE FROM devices WHERE room = ? AND device = ?"),
    lost: db.prepare("DELETE FROM devices WHERE device = ?"),
    silent: db.prepare("DELETE FROM devices WHERE room = ?"),
    rung: db.prepare("UPDATE devices SET rung = ? WHERE room = ? AND device = ?"),
    idle: db.prepare("SELECT id FROM rooms WHERE day < ?"),
    idleGuests: db.prepare("SELECT id FROM rooms WHERE guest = 1 AND day < ?"),
  };
  /** room → client → { res, last, at } */
  const lines = new Map();
  const open = new Set();
  const networks = new Map();
  let guests = 0;
  const write = (id, event, data, except) => {
    for (const [client, l] of lines.get(id) ?? []) if (client !== except) l.res.write(`event: ${event}\ndata: ${id} ${data}\n\n`);
  };
  const store = await openStore(home, {
    keepFree,
    allMax,
    base: "/api/room/",
    maxVaults: maxRooms,
    maxBytes,
    changed: (id, rev, req) => write(id, "rev", rev, String(req.headers["x-client"] ?? "")),
  });
  const today = () => Math.floor(Date.now() / DAY);
  const end = (id) => {
    write(id, "end", "");
    lines.delete(id);
    q.drop.run(id);
    q.silent.run(id);
    store.drop(id);
  };
  const tidy = () => {
    q.idle.all(today() - idle).forEach((r) => end(r.id));
    q.idleGuests.all(today() - guestIdle).forEach((r) => end(r.id));
    // opened, but nothing ever arrived
    q.idle.all(today() - 2).forEach((r) => store.isEmpty(r.id) && end(r.id));
  };
  tidy();
  const timers = [
    setInterval(tidy, DAY / 4).unref(),
    // proxies cut silent lines
    setInterval(() => open.forEach((res) => res.write(":\n\n")), 20_000).unref(),
  ];

  /** Tells everyone who is not there. The devices know the names; from here they only get ids. */
  async function ring(id, member, kind) {
    const there = new Set([...(lines.get(id)?.values() ?? [])].map((l) => l.device));
    const now = Date.now();
    const to = q.devices.all(id).filter((d) => d.member !== member && !there.has(d.device) && now - d.rung > QUIET[kind]);
    for (const d of to) q.rung.run(now, id, d.device); // before sending, so nobody is rung twice
    await Promise.all(to.map(async (d) => (await push.send(d, { r: id, m: member, k: kind }, id)) === "gone" && q.lost.run(d.device)));
  }

  function listen(res, url, network, known) {
    const client = url.searchParams.get("client") ?? "";
    const device = url.searchParams.get("push") ?? "";
    const ids = [...new Set((url.searchParams.get("rooms") ?? "").split(","))];
    if (!CLIENT.test(client) || ids.length > MAX_LISTEN || !ids.every((id) => ROOM.test(id))) throw error(400, "Ungültige Anfrage.");
    if (open.size >= MAX_LINES || (!known && guests >= GUEST_LINES) || (networks.get(network) ?? 0) >= LINES_PER_NETWORK) throw error(429, "Gerade sind zu viele Leute da.");
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", "x-accel-buffering": "no" });
    res.write("retry: 3000\n\n");
    if (!ids.some((id) => q.get.get(id))) {
      for (const id of ids) res.write(`event: end\ndata: ${id} \n\n`);
      return res.end();
    }
    open.add(res);
    if (!known) guests++;
    networks.set(network, (networks.get(network) ?? 0) + 1);
    const mine = new Map();
    for (const id of ids) {
      if (!q.get.get(id)) {
        res.write(`event: end\ndata: ${id} \n\n`);
        continue;
      }
      const room = lines.get(id) ?? new Map();
      if (room.size >= PER_ROOM && !room.has(client)) continue;
      for (const [c, l] of room) if (c !== client && l.last && Date.now() - l.at < FRESH) res.write(`event: say\ndata: ${id} ${l.last}\n\n`);
      const l = { res, last: null, at: 0, device };
      lines.set(id, room);
      room.set(client, l);
      mine.set(id, l);
    }
    // someone who reads too slowly must not fill the memory
    const guard = setInterval(() => res.writableLength > MAX_WAITING && res.destroy(), 2000).unref();
    res.once("close", () => {
      open.delete(res);
      if (!known) guests--;
      networks.set(network, networks.get(network) - 1);
      if (!networks.get(network)) networks.delete(network);
      clearInterval(guard);
      for (const [id, l] of mine) {
        const room = lines.get(id);
        if (room?.get(client) === l) room.delete(client);
        if (room && !room.size) lines.delete(id);
      }
    });
  }

  return {
    /** Ends the open lines, which would never end by themselves. */
    hangUp() {
      timers.forEach(clearInterval);
      open.forEach((res) => res.end());
    },
    close() {
      store.close();
      db.close();
    },
    count: () => q.count.get().n,
    pushKey: push.key,
    /** `known`: may open rooms and write. `mayAdd()`: not too many new ones. `visited` is called when someone knows a room. */
    async handle(req, res, url, send, { known, visited, readBytes, network, mayAdd }) {
      const m = PATH.exec(url.pathname);
      try {
        if (url.pathname === "/api/room/live") return req.method === "GET" ? listen(res, url, network, known) : send(res, 405, { error: "Nicht erlaubt" });
        const id = m?.[1] ?? url.pathname.split("/")[3];
        const room = ROOM.test(id ?? "") ? q.get.get(id) : undefined;
        const kill = String(req.headers["x-kill"] ?? "");
        if (m && !m[2] && req.method === "POST") {
          const guest = !known;
          if (guest && req.headers["x-small"] !== "1") throw error(401, "Bitte melde dich mit deinem Zugangscode an.");
          if (!HEX.test(kill)) throw error(400, "Ungültige Anfrage.");
          if (room && room.kill !== kill) throw error(409, "Vergeben.");
          const { n, guests: theirs } = q.count.get();
          if (!room && (n >= maxRooms || (guest && theirs >= maxGuests))) throw error(507, "Der Speicher auf dem Server ist voll.");
          if (!room && !mayAdd()) throw error(429, "Das waren sehr viele auf einmal. Bitte versuch es später noch einmal.");
          if (!room) q.add.run(id, kill, today(), guest ? 1 : 0);
          store.create(id);
          return send(res, 200, { ok: true });
        }
        if (!room) throw error(404, "Dieses gemeinsame Heft gibt es nicht mehr.");
        if (room.day !== today()) q.used.run(today(), id);
        if (m && !m[2] && req.method === "DELETE") {
          if (!timingSafeEqual(createHash("sha256").update(kill).digest(), Buffer.from(room.kill, "hex"))) throw error(403, "Nicht erlaubt");
          end(id);
          return send(res, 200, { ok: true });
        }
        if (m?.[2] === "/push" || m?.[2] === "/ring") {
          if (m[2] === "/push" && req.method === "GET") return send(res, 200, { key: push.key });
          if (!known) throw error(401, "Bitte melde dich mit deinem Zugangscode an.");
          let body;
          try {
            body = JSON.parse((await readBytes(req, 4096)).toString()) ?? {};
          } catch (e) {
            if (e.status) throw e;
            throw error(400, "Ungültige Anfrage.");
          }
          if (req.method === "DELETE") {
            if (typeof body.endpoint === "string") q.unsubscribe.run(id, deviceOf(body.endpoint));
            return send(res, 200, { ok: true });
          }
          if (!CLIENT.test(body.member ?? "")) throw error(400, "Ungültige Anfrage.");
          if (m[2] === "/ring") {
            if (req.method !== "POST" || !Object.hasOwn(QUIET, body.kind)) throw error(400, "Ungültige Anfrage.");
            send(res, 200, { ok: true }); // nobody has to wait for the push services
            return void ring(id, body.member, body.kind).catch((e) => console.error("Push:", e?.message));
          }
          const s = cleanSubscription(body);
          if (req.method !== "PUT" || !s) throw error(400, "Ungültige Anfrage.");
          const have = q.devices.all(id);
          const device = deviceOf(s.endpoint);
          if (have.length >= DEVICES_PER_ROOM && !have.some((d) => d.device === device)) throw error(429, "Gerade sind zu viele Leute da.");
          q.subscribe.run(id, device, body.member, s.endpoint, s.p256dh, s.auth);
          return send(res, 200, { ok: true });
        }
        if (m?.[2]) {
          const client = String(req.headers["x-client"] ?? "");
          if (!CLIENT.test(client)) throw error(400, "Ungültige Anfrage.");
          if (req.method !== "POST") return send(res, 405, { error: "Nicht erlaubt" });
          if (!known && !room.guest) throw error(401, "Bitte melde dich mit deinem Zugangscode an.");
          const text = (await readBytes(req, room.guest ? SMALL_SAY : MAX_SAY)).toString("base64");
          const line = lines.get(id)?.get(client);
          if (line && req.headers["x-keep"] === "1") Object.assign(line, { last: text, at: Date.now() });
          write(id, "say", text, client);
          return send(res, 200, { ok: true });
        }
        if (req.method !== "GET" && !known && !room.guest) throw error(401, "Bitte melde dich mit deinem Zugangscode an.");
        if (req.method === "GET" && !room.guest) visited();
        return await store.handle(req, res, url, send, room.guest ? SMALL : undefined);
      } catch (e) {
        if (!e.shown || res.headersSent) throw e;
        send(res, e.status, { error: e.shown });
      }
    },
  };
}
