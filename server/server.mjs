// Meganotes server: delivers the app and gives it access to the AI.
//
// The Anthropic key only exists here, as a secret of the server. The app signs in
// once with an access code and then holds a cookie that scripts cannot read.
// Page contents are passed through and neither stored nor logged.
//
// Environment:
//   ANTHROPIC_API_KEY   key used for all requests          } without both, the built-in
//   APP_CODE            access code, at least 12 characters } AI is simply switched off
//   DATA_DIR            where synced data goes (a volume). Without it or without APP_CODE
//                       there is no syncing between devices and no sending by link.
//   AI_DAILY_LIMIT_USD  spending brake per day (default 3). It is kept in memory and starts
//                       again when the machine restarts, so the hard limit belongs in the
//                       Claude Console (monthly spend limit).
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { chownSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, relative, sep } from "node:path";
import { Readable } from "node:stream";
import { gzipSync } from "node:zlib";
import { openBoxes } from "./box.mjs";
import { openPartners } from "./partner.mjs";
import { openRooms } from "./room.mjs";
import { openShares } from "./share.mjs";
import { openStore } from "./sync.mjs";

const env = process.env;
const ROOT = env.STATIC_DIR ?? new URL("./public", import.meta.url).pathname;
const UPSTREAM = env.ANTHROPIC_BASE_URL ?? "https://api.anthropic.com";
const KEY = env.ANTHROPIC_API_KEY ?? "";
const CODE = env.APP_CODE ?? "";
const LOGIN = CODE.length >= 12;
const AI = KEY.length > 0 && LOGIN;
const DAILY_USD = Number(env.AI_DAILY_LIMIT_USD ?? 3);
const SECURE = env.INSECURE_COOKIE !== "1"; // only for tests over plain http

if ((KEY || CODE) && !LOGIN) console.warn("AI and syncing are off: APP_CODE is missing or shorter than 12 characters.");

// A new volume belongs to root. Take it over, then give up all privileges for good.
const ROOT_USER = process.getuid?.() === 0;
if (ROOT_USER && env.RUN_AS) {
  const id = Number(env.RUN_AS);
  if (!(id > 0)) throw new Error("RUN_AS must be a user id");
  if (env.DATA_DIR) {
    try {
      mkdirSync(env.DATA_DIR, { recursive: true });
      chownSync(env.DATA_DIR, id, id);
    } catch (e) {
      console.error("DATA_DIR:", e.code);
    }
  }
  process.setgroups([]);
  process.setgid(id);
  process.setuid(id);
}

let store = null,
  shares = null,
  boxes = null,
  partners = null,
  rooms = null;
if (env.DATA_DIR) {
  try {
    const options = env.KEEP_FREE_MB ? { keepFree: Number(env.KEEP_FREE_MB) * 1024 * 1024 } : {};
    store = await openStore(env.DATA_DIR, options);
    boxes = await openBoxes(env.DATA_DIR);
    partners = await openPartners(env.DATA_DIR);
    rooms = await openRooms(env.DATA_DIR, {
      ...options,
      ...(env.FLY_APP_NAME ? { contact: `https://${env.FLY_APP_NAME}.fly.dev` } : {}),
      ...(env.ROOM_MB ? { maxBytes: Number(env.ROOM_MB) * 1024 * 1024 } : {}),
      ...(env.ROOMS_ALL_MB ? { allMax: Number(env.ROOMS_ALL_MB) * 1024 * 1024 } : {}),
    });
    shares = await openShares(env.DATA_DIR, env.SHARE_GUEST_MB ? { ...options, guestMax: Number(env.SHARE_GUEST_MB) * 1024 * 1024 } : options);
  } catch (e) {
    // the app itself has to work without it
    console.error("Syncing is off:", e?.message);
  }
}

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const SESSION_DAYS = 180;
const MAX_BODY = 8 * 1024 * 1024;
const MAX_TOKENS = 16_000;
/** USD per million tokens: input, output */
const PRICES = {
  "claude-opus-5-5": [4, 20],
  "claude-sonnet-5-5": [2, 10],
  "claude-haiku-5-5": [0.1, 0.5], // up to 100k tokens per prompt, five times that beyond
};

// ------------------------------------------------------------------ static files

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json",
};

const files = new Map();
for (const f of readdirSync(ROOT, { recursive: true, withFileTypes: true })) {
  if (!f.isFile()) continue;
  const full = join(f.parentPath, f.name);
  const path = "/" + relative(ROOT, full).split(sep).join("/");
  const body = readFileSync(full);
  const type = TYPES[extname(f.name)] ?? "application/octet-stream";
  const zip = /text|javascript|svg|manifest|wasm/.test(type) ? gzipSync(body, { level: 9 }) : null;
  files.set(path, { body, zip, type, etag: `"${createHash("sha256").update(body).digest("base64url").slice(0, 20)}"` });
}

/** which build is served, so running apps notice a newer one */
const APP = /assets\/(index-[\w-]+\.js)/.exec(files.get("/index.html")?.body.toString() ?? "")?.[1] ?? "";

const SECURITY = {
  "content-security-policy": [
    "default-src 'none'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "style-src 'self'",
    "style-src-attr 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data: blob:",
    "media-src 'self' blob:",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    // the last two are only used by people who enter a key of their own
    "connect-src 'self' data: blob: https://api.anthropic.com https://openrouter.ai",
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join("; "),
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "permissions-policy": "camera=(self), geolocation=(), payment=(), usb=(), microphone=(self)",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
  "strict-transport-security": "max-age=31536000",
};

function serveFile(req, res, path) {
  const f = files.get(path === "/" ? "/index.html" : path);
  if (!f) return send(res, 404, { error: "Nicht gefunden" });
  res.setHeader("cache-control", path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache");
  res.setHeader("etag", f.etag);
  if (req.headers["if-none-match"] === f.etag) return res.writeHead(304).end();
  const zip = f.zip && /\bgzip\b/.test(req.headers["accept-encoding"] ?? "");
  res.setHeader("content-type", f.type);
  if (f.zip) res.setHeader("vary", "accept-encoding");
  if (zip) res.setHeader("content-encoding", "gzip");
  const body = zip ? f.zip : f.body;
  res.setHeader("content-length", body.length);
  res.writeHead(200).end(req.method === "HEAD" ? undefined : body);
}

// ------------------------------------------------------------------ helpers

function send(res, status, data) {
  if (res.headersSent) return res.end();
  const answer = () => {
    if (res.headersSent) return;
    res.setHeader("cache-control", "no-store");
    res.writeHead(status, { "content-type": "application/json; charset=utf-8" }).end(JSON.stringify(data));
  };
  if (status < 400) return answer();
  readRest(res.req).then((all) => {
    if (!all && !res.headersSent) res.setHeader("connection", "close");
    answer();
  });
}

const MAX_REST = 10 * 1024 * 1024;
/**
 * Safari never sees an answer that arrives while it is still sending ("Load failed").
 * So a refused request is read to its end first, unless it is far too large.
 */
function readRest(req) {
  if (req.complete || req.destroyed) return Promise.resolve(req.complete);
  if (Number(req.headers["content-length"] ?? 0) > MAX_REST) return Promise.resolve(false);
  return new Promise((done) => {
    let size = 0;
    req.on("data", (d) => (size += d.length) > MAX_REST && (req.pause(), done(false)));
    for (const e of ["end", "close", "error"]) req.once(e, () => done(req.complete));
    req.resume();
  });
}

/** Errors in the shape the Anthropic SDK understands. */
const fail = (res, status, type, message) => {
  if (!res.headersSent) res.setHeader("x-should-retry", "false");
  send(res, status, { type: "error", error: { type, message } });
};

/** Sliding window counter; returns false when the limit is reached. */
function limiter(max, windowMs) {
  const hits = new Map();
  setInterval(() => {
    const old = Date.now() - windowMs;
    for (const [k, v] of hits) if (v.at(-1) < old) hits.delete(k);
  }, MINUTE).unref();
  return (key) => {
    const now = Date.now();
    const list = (hits.get(key) ?? []).filter((t) => t > now - windowMs);
    if (list.length >= max) return false;
    list.push(now);
    hits.set(key, list);
    return true;
  };
}

/** Whose request it is, for counting. An IPv6 user has a whole /64 of addresses. */
function network(req) {
  // Fly sets this header itself and overwrites whatever a client sends
  const ip = String(req.headers["fly-client-ip"] ?? req.socket.remoteAddress ?? "");
  if (!ip.includes(":") || /^::ffff:[\d.]+$/i.test(ip)) return ip;
  const [head, tail] = ip.toLowerCase().split("::");
  const a = head ? head.split(":") : [],
    b = tail ? tail.split(":") : [];
  const groups = tail === undefined ? a : [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill("0"), ...b];
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":");
}

async function readBytes(req, max) {
  if (Number(req.headers["content-length"] ?? 0) > max) throw Object.assign(new Error("too large"), { status: 413 });
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > max) throw Object.assign(new Error("too large"), { status: 413 });
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

async function readBody(req, max) {
  const bytes = await readBytes(req, max);
  try {
    return JSON.parse(bytes.toString("utf8"));
  } catch {
    throw Object.assign(new Error("invalid json"), { status: 400 });
  }
}

// ------------------------------------------------------------------ sign-in

// Guests hold something signed with this key, too. Made from the code alone, it would let
// them try out codes at home, as fast as they like; so a secret of the server goes into it.
function serverSecret() {
  if (!env.DATA_DIR) return ""; // no storage, no guests
  const file = join(env.DATA_DIR, "session.key");
  try {
    writeFileSync(file, randomBytes(32), { flag: "wx", mode: 0o600 });
  } catch (e) {
    if (e.code !== "EEXIST") console.error("session.key:", e.code);
  }
  try {
    const secret = readFileSync(file);
    if (secret.length === 32) return secret;
  } catch {
    /* below */
  }
  return randomBytes(32); // then devices have to sign in again after a restart
}
// changing the code signs every device out
const codeKey = createHash("sha256").update(`meganotes-session|${CODE}`).digest();
const signKey = createHmac("sha256", codeKey).update(serverSecret()).digest();
const signWith = (key, s) => createHmac("sha256", key).update(s).digest("base64url");
const sign = (s) => signWith(signKey, s);
const digest = (s) => createHash("sha256").update(String(s)).digest();
const COOKIE = SECURE ? "__Host-mega" : "mega";

function newSession() {
  const payload = `${randomBytes(12).toString("base64url")}.${Date.now() + SESSION_DAYS * DAY}`;
  return `${payload}.${sign(payload)}`;
}

/** `purpose` is part of the signature, so one kind of cookie never passes for another. */
function readCookie(req, name, purpose = "") {
  if (!LOGIN) return null;
  const raw = (req.headers.cookie ?? "").split(/;\s*/).find((c) => c.startsWith(name + "="));
  const [id, exp, mac] = (raw?.slice(name.length + 1) ?? "").split(".");
  // without "|" in it, an id can never contain a purpose itself
  if (!/^[\w-]+$/.test(id ?? "") || !exp || !mac) return null;
  // cookies from before there was the secret run out by July 2027; no new ones are made like that
  if (![signKey, codeKey].some((k) => timingSafeEqual(digest(mac), digest(signWith(k, `${purpose}${id}.${exp}`))))) return null;
  return Number(exp) > Date.now() ? id : null;
}
const session = (req) => readCookie(req, COOKIE);

function setCookie(res, value, maxAge, name = COOKIE) {
  res.setHeader("set-cookie", `${name}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${SECURE ? "; Secure" : ""}`);
}

// Whoever was sent a notebook may send some, too (and nothing else): that way it can go
// from hand to hand without everybody needing the access code.
const PASS = COOKIE + "-pass";
const FOR_PASS = "pass|";
const pass = (req) => readCookie(req, PASS, FOR_PASS);
function newPass() {
  const payload = `${randomBytes(12).toString("base64url")}.${Date.now() + SESSION_DAYS * DAY}`;
  return `${payload}.${sign(FOR_PASS + payload)}`;
}

const loginPerIp = limiter(8, 15 * MINUTE);
const loginTotal = limiter(100, 15 * MINUTE);

async function login(req, res) {
  if (!LOGIN) return send(res, 503, { error: "Auf dem Server ist noch kein Zugangscode eingerichtet." });
  const ip = network(req);
  if (!loginPerIp(ip) || !loginTotal("all")) return send(res, 429, { error: "Zu viele Versuche. Bitte warte eine Viertelstunde." });
  const { code } = await readBody(req, 2048);
  if (typeof code !== "string" || !timingSafeEqual(digest(code.trim()), digest(CODE))) {
    return send(res, 401, { error: "Der Zugangscode stimmt nicht." });
  }
  setCookie(res, newSession(), SESSION_DAYS * 86400);
  send(res, 200, { ok: true });
}

// ------------------------------------------------------------------ AI

const perMinute = limiter(30, MINUTE);
const running = new Map();
let spent = { day: "", usd: 0 };

function budgetLeft() {
  const day = new Date().toISOString().slice(0, 10);
  if (spent.day !== day) spent = { day, usd: 0 };
  return spent.usd < DAILY_USD;
}

// Page images are big and the machine is small: large requests take turns until
// they have been handed on to Claude. Small ones pass at once.
let inFlight = 0;
const queue = [];
function admit() {
  while (queue.length && (inFlight === 0 || inFlight + queue[0].bytes <= MAX_BODY)) {
    const next = queue.shift();
    inFlight += next.bytes;
    next.go();
  }
}

/** Waits for a turn; returns a function that ends it (safe to call twice). */
async function takeTurn(req, res) {
  const length = Number(req.headers["content-length"]);
  if (length > MAX_BODY) throw Object.assign(new Error("too large"), { status: 413 });
  const entry = { bytes: Number.isFinite(length) ? length : MAX_BODY };
  await new Promise((go, reject) => {
    entry.go = go;
    const leave = () => {
      const i = queue.indexOf(entry);
      if (i >= 0) queue.splice(i, 1);
      reject(Object.assign(new Error("gone"), { status: 400 }));
    };
    res.once("close", leave);
    queue.push(entry);
    admit();
  });
  let done = false;
  const end = () => {
    if (done) return;
    done = true;
    inFlight -= entry.bytes;
    admit();
  };
  res.once("close", end);
  return end;
}

/** Only what the app needs: no other models, no paid server tools, no surprises. */
function cleanRequest(b) {
  if (!b || typeof b !== "object" || Array.isArray(b)) return null;
  if (!Object.hasOwn(PRICES, b.model) || !Array.isArray(b.messages) || !b.messages.length) return null;
  if (b.tools !== undefined && (!Array.isArray(b.tools) || b.tools.some((t) => t?.type !== undefined && t.type !== "custom"))) return null;
  const out = {};
  for (const k of ["model", "messages", "system", "tools", "output_config", "stream"]) if (b[k] !== undefined) out[k] = b[k];
  // only the standard fallback: a list could name any other model
  if (b.fallbacks === "default") out.fallbacks = "default";
  out.max_tokens = Math.min(MAX_TOKENS, Math.max(1, Math.floor(Number(b.max_tokens)) || 4000));
  return out;
}

async function ai(req, res) {
  const id = session(req);
  if (id && !AI) return fail(res, 503, "api_error", "Die eingebaute KI ist noch nicht eingerichtet.");
  if (!id) return fail(res, 401, "authentication_error", "Bitte melde dich mit deinem Zugangscode an.");
  if (!budgetLeft()) return fail(res, 429, "rate_limit_error", "Das Tagesbudget für die KI ist aufgebraucht. Morgen geht es weiter.");
  if ((running.get(id) ?? 0) >= 4 || !perMinute(id)) return fail(res, 429, "rate_limit_error", "Zu viele Anfragen auf einmal. Bitte kurz warten.");
  running.set(id, (running.get(id) ?? 0) + 1);
  try {
    await forward(req, res);
  } finally {
    running.set(id, running.get(id) - 1);
    if (!running.get(id)) running.delete(id);
  }
}

async function forward(req, res) {
  const endTurn = await takeTurn(req, res);
  let body = cleanRequest(await readBody(req, MAX_BODY));
  if (!body) return fail(res, 400, "invalid_request_error", "Diese Anfrage ist nicht erlaubt.");
  const { model } = body;

  const headers = { "content-type": "application/json", "x-api-key": KEY, "anthropic-version": "2023-06-01" };
  // the app's SDK decides which API version it understands
  const version = req.headers["anthropic-version"];
  if (typeof version === "string" && /^\d{4}-\d{2}-\d{2}$/.test(version)) headers["anthropic-version"] = version;
  const beta = req.headers["anthropic-beta"];
  if (typeof beta === "string" && /^server-side-fallback-[\d-]+$/.test(beta)) headers["anthropic-beta"] = beta;
  else delete body.fallbacks;

  const abort = new AbortController();
  res.on("close", () => abort.abort());
  const used = {};
  try {
    let payload = Buffer.from(JSON.stringify(body));
    body = null; // free the memory as early as possible
    const sending = fetch(`${UPSTREAM}/v1/messages${headers["anthropic-beta"] ? "?beta=true" : ""}`, {
      method: "POST",
      headers,
      body: payload,
      signal: abort.signal,
    });
    payload = null;
    const up = await sending;
    endTurn();
    if (up.status === 401 || up.status === 403) {
      console.error("Upstream rejected the server key:", up.status);
      return fail(res, 502, "api_error", "Der KI-Zugang des Servers funktioniert gerade nicht.");
    }
    res.writeHead(up.status, {
      "content-type": up.headers.get("content-type") ?? "application/json",
      "cache-control": "no-store",
      ...(up.headers.get("retry-after") ? { "retry-after": up.headers.get("retry-after") } : {}),
    });
    // pass everything on immediately and only pick the token counts out of it
    let tail = "";
    const decoder = new TextDecoder();
    for await (const chunk of Readable.fromWeb(up.body)) {
      if (!res.write(chunk)) await new Promise((r) => (res.once("drain", r), res.once("close", r)));
      const text = tail + decoder.decode(chunk, { stream: true });
      for (const m of text.matchAll(/"(cache_creation_input|cache_read_input|input|output)_tokens":(\d+)(?=\D)/g)) {
        used[m[1]] = Math.max(used[m[1]] ?? 0, +m[2]);
      }
      tail = text.slice(-80);
    }
    res.end();
  } catch (e) {
    if (abort.signal.aborted) return res.destroy();
    console.error("AI request failed:", e?.name);
    fail(res, 502, "api_error", "Claude ist gerade nicht erreichbar.");
  } finally {
    // also counts answers that were cancelled half way; cached input is rounded up to full price
    const input = (used.input ?? 0) + (used.cache_creation_input ?? 0) * 1.25 + (used.cache_read_input ?? 0);
    const [i, o] = PRICES[model];
    const long = model === "claude-haiku-5-5" && input > 100_000 ? 5 : 1;
    spent.usd += ((input * i + (used.output ?? 0) * o) * long) / 1e6;
  }
}

// ------------------------------------------------------------------ syncing

let syncing = 0;

async function sync(req, res, url) {
  if (!store || !LOGIN) return send(res, 503, { error: "Der Abgleich ist auf dem Server nicht eingerichtet." });
  if (!session(req)) return send(res, 401, { error: "Bitte melde dich mit deinem Zugangscode an." });
  if (syncing >= 24) return res.setHeader("retry-after", "2"), send(res, 429, { error: "Der Server ist gerade beschäftigt." });
  syncing++;
  try {
    await store.handle(req, res, url, send);
  } finally {
    syncing--;
  }
}

// ------------------------------------------------------------------ sending notebooks

let sharing = 0;
// a whole school may have the same address
const sharesPerIp = limiter(2000, 60 * MINUTE);
const sendsPerIp = limiter(300, 60 * MINUTE);

async function share(req, res, url) {
  if (!shares || !LOGIN) return send(res, 503, { error: "Links sind auf dem Server nicht eingerichtet." });
  const ip = network(req);
  if (sharing >= 12) return res.setHeader("retry-after", "2"), send(res, 429, { error: "Der Server ist gerade beschäftigt." });
  if (!sharesPerIp(ip) || (req.method === "PUT" && !sendsPerIp(ip))) return send(res, 429, { error: "Das waren sehr viele Hefte. Bitte versuch es später noch einmal." });
  const signedIn = !!session(req);
  const known = signedIn || !!pass(req);
  sharing++;
  try {
    await shares.handle(req, res, url, send, {
      sender: known ? { guest: !signedIn } : null,
      fetched: () => known || setCookie(res, newPass(), SESSION_DAYS * 86400, PASS),
    });
  } finally {
    sharing--;
  }
}

const boxesPerIp = limiter(3000, 10 * MINUTE);
const newBoxes = limiter(300, 60 * MINUTE);
const notesPerIp = limiter(600, 60 * MINUTE);
// "is still learning": takes the place of what was said before; a whole school may have the same address
const newsPerIp = limiter(6000, 60 * MINUTE);
// people nobody has let in yet; a school class may sign up at once
const guestBoxes = limiter(40, 60 * MINUTE);
const guestBoxesAll = limiter(400, 60 * MINUTE);
const guestNotes = limiter(60, 60 * MINUTE);
const guestNotesAll = limiter(1500, 60 * MINUTE);
// names can be guessed, but not all of them tried
const looksPerIp = limiter(90, 10 * MINUTE);
const asksPerIp = limiter(60, 60 * MINUTE);
const namesPerIp = limiter(60, 60 * MINUTE);

async function name(req, res, url) {
  if (!boxes || !LOGIN) return send(res, 503, { error: "Freunde sind auf dem Server nicht eingerichtet." });
  const ip = network(req);
  const known = !!session(req) || !!pass(req);
  await boxes.handleName(req, res, url, send, { known, readBytes, mayLook: () => looksPerIp(ip), mayAsk: () => asksPerIp(ip) && (known || guestNotesAll("all")), mayName: () => namesPerIp(ip) });
}

async function box(req, res, url) {
  if (!boxes || !LOGIN) return send(res, 503, { error: "Freunde sind auf dem Server nicht eingerichtet." });
  const ip = network(req);
  if (!boxesPerIp(ip)) return send(res, 429, { error: "Der Server ist gerade beschäftigt." });
  const known = !!session(req) || !!pass(req);
  await boxes.handle(req, res, url, send, {
    known,
    readBytes,
    mayAdd: () => (known ? newBoxes(ip) : guestBoxes(ip) && guestBoxesAll("all")),
    mayDrop: (replaces) => (replaces ? newsPerIp(ip) : known ? notesPerIp(ip) : guestNotes(ip) && guestNotesAll("all")),
    // knowing somebody's box is like having been sent something by them
    visited: () => known || setCookie(res, newPass(), SESSION_DAYS * 86400, PASS),
  });
}

const roomsPerIp = limiter(20_000, 10 * MINUTE);
const newRooms = limiter(120, 60 * MINUTE);
// people nobody has let in yet; a school class may begin at once
const guestRooms = limiter(40, 60 * MINUTE);
const guestRoomsAll = limiter(300, 60 * MINUTE);

async function room(req, res, url) {
  if (!rooms || !LOGIN) return send(res, 503, { error: "Gemeinsame Hefte sind auf dem Server nicht eingerichtet." });
  const ip = network(req);
  if (!roomsPerIp(ip)) return res.setHeader("retry-after", "5"), send(res, 429, { error: "Der Server ist gerade beschäftigt." });
  const known = !!session(req) || !!pass(req);
  await rooms.handle(req, res, url, send, { known, readBytes, network: ip, mayAdd: () => (known ? newRooms(ip) : guestRooms(ip) && guestRoomsAll("all")), visited: () => known || setCookie(res, newPass(), SESSION_DAYS * 86400, PASS) });
}

// ------------------------------------------------------------------ recommendations

const partnersPerIp = limiter(600, 10 * MINUTE);
const countsPerIp = limiter(40, 24 * 60 * MINUTE);

async function partner(req, res, url) {
  if (!partners || !LOGIN) return send(res, 503, { error: "Das ist auf dem Server nicht eingerichtet." });
  const ip = network(req);
  if (!partnersPerIp(ip)) return send(res, 429, { error: "Der Server ist gerade beschäftigt." });
  const signedIn = !!session(req);
  await partners.handle(req, res, url, send, {
    signedIn,
    known: signedIn || !!pass(req),
    readBytes,
    visited: () => setCookie(res, newPass(), SESSION_DAYS * 86400, PASS),
    mayCount: (what) => countsPerIp(`${ip}|${what}`),
  });
}

// ------------------------------------------------------------------ routes

/** Requests that change something must come from our own page. */
function sameOrigin(req) {
  const site = req.headers["sec-fetch-site"];
  if (site) return site === "same-origin";
  try {
    return new URL(req.headers.origin).host === req.headers.host;
  } catch {
    return false;
  }
}

const server = createServer(async (req, res) => {
  for (const [k, v] of Object.entries(SECURITY)) res.setHeader(k, v);
  try {
    const url = new URL(req.url, "http://x");
    const path = url.pathname;
    if (!path.startsWith("/api/")) {
      if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, { error: "Nicht erlaubt" });
      return serveFile(req, res, path);
    }
    if (req.method === "GET" && path === "/api/status") {
      const signedIn = !!session(req);
      return send(res, 200, { ai: AI, sync: LOGIN && !!store, disk: !!store, signedIn, share: LOGIN && !!shares, maySend: signedIn || !!pass(req), app: APP, ...(CODE && !LOGIN ? { codeShort: true } : {}), ...(store && signedIn ? { vaults: store.count() } : {}) });
    }
    if (path.startsWith("/api/sync/")) {
      if (req.method !== "GET" && !sameOrigin(req)) return send(res, 403, { error: "Nicht erlaubt" });
      return await sync(req, res, url);
    }
    if (path.startsWith("/api/share/")) {
      if (req.method !== "GET" && !sameOrigin(req)) return send(res, 403, { error: "Nicht erlaubt" });
      return await share(req, res, url);
    }
    if (path.startsWith("/api/room/")) {
      if (req.method !== "GET" && !sameOrigin(req)) return send(res, 403, { error: "Nicht erlaubt" });
      return await room(req, res, url);
    }
    if (path.startsWith("/api/box/")) {
      if (req.method !== "GET" && !sameOrigin(req)) return send(res, 403, { error: "Nicht erlaubt" });
      return await box(req, res, url);
    }
    if (path === "/api/about" || path === "/api/partners" || path.startsWith("/api/partner/")) {
      if (req.method !== "GET" && !sameOrigin(req)) return send(res, 403, { error: "Nicht erlaubt" });
      return await partner(req, res, url);
    }
    if (path.startsWith("/api/name/")) {
      if (req.method !== "GET" && !sameOrigin(req)) return send(res, 403, { error: "Nicht erlaubt" });
      return await name(req, res, url);
    }
    if (req.method !== "POST") return send(res, 405, { error: "Nicht erlaubt" });
    if (!sameOrigin(req)) return send(res, 403, { error: "Nicht erlaubt" });
    if (path === "/api/login") return await login(req, res);
    if (path === "/api/logout") {
      setCookie(res, "", 0);
      return send(res, 200, { ok: true });
    }
    if (path === "/api/ai/v1/messages") return await ai(req, res);
    send(res, 404, { error: "Nicht gefunden" });
  } catch (e) {
    const status = e?.status ?? (e instanceof URIError || e instanceof TypeError ? 400 : 500);
    if (status === 500) console.error("Unexpected:", e?.name, e?.message);
    fail(res, status, "invalid_request_error", status === 413 ? "Die Anfrage ist zu groß." : "Die Anfrage konnte nicht verarbeitet werden.");
  }
});
server.requestTimeout = 5 * MINUTE;
server.headersTimeout = 20_000;
server.keepAliveTimeout = 65_000; // longer than the browser waits, so no request hits a closing connection
server.listen(Number(env.PORT ?? 8080), () => console.log(`Meganotes on port ${server.address().port}, AI ${AI ? "on" : "off"}, syncing ${store ? "on" : "off"}`));
for (const s of ["SIGTERM", "SIGINT"]) process.on(s, () => (rooms?.hangUp(), server.close(() => (store?.close(), rooms?.close(), shares?.close(), boxes?.close(), partners?.close(), process.exit(0))), setTimeout(() => process.exit(0), 8000).unref()));
