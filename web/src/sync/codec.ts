// Turns records into encrypted packets and back. The key is made from the sync code,
// which only the person's devices know; the server gets neither code nor key.
const VERSION = 1;
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; // no I, L, O, U: easy to mistake
const LENGTH = 25; // 125 bits

type Bytes = Uint8Array<ArrayBuffer>;

export function newCode(length = LENGTH): string {
  return [...crypto.getRandomValues(new Uint8Array(length))].map((b) => ALPHABET[b & 31]).join("");
}

export const showCode = (code: string) => code.match(/.{5}/g)!.join("-");

/** What someone typed, or null if it can't be a code. */
export function readCode(text: string, length = LENGTH): string | null {
  const c = text.toUpperCase().replace(/[\s\-–—.]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  return c.length === length && [...c].every((x) => ALPHABET.includes(x)) ? c : null;
}

export interface Keys {
  vault: string;
  aes: CryptoKey;
  mac: CryptoKey;
}

const text = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");

/** `salt` keeps keys for different purposes apart. */
export async function deriveKeys(code: string, salt = "meganotes-sync-1"): Promise<Keys> {
  const root = await crypto.subtle.importKey("raw", text.encode(code), "HKDF", false, ["deriveBits", "deriveKey"]);
  const use = (info: string) => ({ name: "HKDF", hash: "SHA-256", salt: text.encode(salt), info: text.encode(info) });
  return {
    vault: hex(await crypto.subtle.deriveBits(use("vault"), root, 128)),
    aes: await crypto.subtle.deriveKey(use("content"), root, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]),
    mac: await crypto.subtle.deriveKey(use("names"), root, { name: "HMAC", hash: "SHA-256", length: 256 }, false, ["sign"]),
  };
}

/** Meaningless but always the same name for a record ("r…") or a piece of a file ("c…"). */
export async function packetName(keys: Keys, kind: "r" | "c", key: string) {
  return kind + hex(await crypto.subtle.sign("HMAC", keys.mac, text.encode(`${kind}:${key}`))).slice(0, 32);
}

/** JSON, with number arrays and blobs appended as they are. */
export async function pack(value: unknown): Promise<Bytes> {
  const parts: Bytes[] = [];
  let at = 0;
  const add = (b: Bytes) => {
    parts.push(b);
    at += b.length;
    return at - b.length;
  };
  const walk = async (v: unknown): Promise<unknown> => {
    if (v instanceof Float32Array) return { $f: [add(new Uint8Array(v.slice().buffer)), v.length] };
    if (v instanceof Blob) {
      const b = new Uint8Array(await v.arrayBuffer());
      return { $b: [add(b), b.length, v.type] };
    }
    if (Array.isArray(v)) {
      const out = [];
      for (const x of v) out.push(await walkFast(x));
      return out;
    }
    if (v && typeof v === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) out[k] = await walkFast(x);
      return out;
    }
    return v;
  };
  // only objects can contain something special; everything else needs no waiting
  const walkFast = (v: unknown) => (v && typeof v === "object" ? walk(v) : v);
  const json = text.encode(JSON.stringify(await walk(value)));
  const out = new Uint8Array(4 + json.length + at);
  new DataView(out.buffer).setUint32(0, json.length, true);
  out.set(json, 4);
  let pos = 4 + json.length;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

export function unpack(bytes: Bytes): unknown {
  const len = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true);
  const raw = 4 + len;
  const json = new TextDecoder().decode(bytes.subarray(4, raw));
  return JSON.parse(json, (_k, v) => {
    if (v && Array.isArray(v.$f)) {
      const from = raw + v.$f[0];
      return new Float32Array(bytes.slice(from, from + v.$f[1] * 4).buffer);
    }
    if (v && Array.isArray(v.$b)) {
      const from = raw + v.$b[0];
      return new Blob([bytes.slice(from, from + v.$b[1])], { type: v.$b[2] });
    }
    return v;
  });
}

const through = async (b: Bytes, s: GenericTransformStream, max = Infinity) => {
  const parts: Bytes[] = [];
  let size = 0;
  // fed by hand: a Blob would do it in one line, but WebKit sometimes fails to read it back
  const { readable, writable } = s as ReadableWritablePair<Bytes, Bytes>;
  const reader = readable.getReader();
  const writer = writable.getWriter();
  void (async () => {
    for (let at = 0; at < b.length; at += 65536) await writer.write(b.subarray(at, at + 65536));
    await writer.close();
  })().catch(() => {}); // the reader gets the same error
  for (let r = await reader.read(); !r.done; r = await reader.read()) {
    parts.push(r.value);
    // a few bytes can unpack to gigabytes
    if ((size += r.value.length) > max) {
      void reader.cancel().catch(() => {});
      throw new Error("Das Heft ist zu groß.");
    }
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

export async function fingerprint(b: Bytes) {
  return hex(await crypto.subtle.digest("SHA-256", b)).slice(0, 32);
}

/** version | compressed? | nonce (12) | AES-256-GCM. The name is authenticated, so packets can't be swapped. */
export async function seal(keys: Keys, name: string, plain: Bytes, compress = true): Promise<Bytes> {
  const zip = compress && typeof CompressionStream !== "undefined";
  const body = zip ? await through(plain, new CompressionStream("deflate-raw")) : plain;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const head = new Uint8Array([VERSION, zip ? 1 : 0]);
  const box = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad(head, name) }, keys.aes, body);
  const out = new Uint8Array(14 + box.byteLength);
  out.set(head);
  out.set(iv, 2);
  out.set(new Uint8Array(box), 14);
  return out;
}

export const OVERHEAD = 14 + 16;

export class TooNew extends Error {}

export async function open(keys: Keys, name: string, packet: Bytes, max = Infinity): Promise<Bytes> {
  if (packet[0] > VERSION) throw new TooNew();
  const head = packet.slice(0, 2);
  const body = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: packet.slice(2, 14), additionalData: aad(head, name) }, keys.aes, packet.subarray(14)));
  return head[1] ? through(body, new DecompressionStream("deflate-raw"), max) : body;
}

function aad(head: Bytes, name: string) {
  const t = text.encode(name);
  const out = new Uint8Array(2 + t.length);
  out.set(head);
  out.set(t, 2);
  return out;
}
