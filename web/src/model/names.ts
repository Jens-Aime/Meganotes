// User names: how they are written, and how to write to somebody whose name is all one knows.

/** Too short to be mistaken for a code (16 or 20 characters). The server checks the same. */
const NAME = /^(?!.*\.\.)[a-z0-9_][a-z0-9_.]{1,13}[a-z0-9_]$/;
const PLAIN: Record<string, string> = { ä: "ae", ö: "oe", ü: "ue", ß: "ss", æ: "ae", ø: "o", ł: "l" };

/** "@Müller " → "mueller"; null if it can't be a user name. */
export function cleanHandle(input: string): string | null {
  const s = input
    .trim()
    .replace(/^@/, "")
    .normalize("NFC")
    .toLowerCase()
    .replace(/[äöüßæøł]/g, (c) => PLAIN[c])
    .normalize("NFKD")
    .replace(/\p{M}/gu, "");
  return NAME.test(s) ? s : null;
}

/** A first idea for a user name, made from the name. */
export function suggestHandle(name: string): string {
  const words = name.trim().split(/\s+/).map((w) => cleanHandle(`${w.replace(/[^\p{L}\p{N}]/gu, "")}__`)?.replace(/_+$/, "") ?? "");
  return cleanHandle(words.filter(Boolean).join("_").slice(0, 15).replace(/[_.]+$/, "")) ?? "";
}

// ------------------------------------------------------------------ writing to a public key

type Bytes = Uint8Array<ArrayBuffer>;
const CURVE = { name: "ECDH", namedCurve: "P-256" };
/** Other notes begin with a small version number. */
const MARK = 0xec;
const POINT = 65;
const utf = new TextEncoder();
const base64 = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b)));

export async function newKeyPair() {
  const k = (await crypto.subtle.generateKey(CURVE, true, ["deriveBits"])) as CryptoKeyPair;
  return { pub: base64(await crypto.subtle.exportKey("raw", k.publicKey)), priv: await crypto.subtle.exportKey("jwk", k.privateKey) };
}

async function shared(own: CryptoKey, other: Bytes, once: Bytes, use: KeyUsage) {
  const bits = await crypto.subtle.deriveBits({ name: "ECDH", public: await crypto.subtle.importKey("raw", other, CURVE, false, []) }, own, 256);
  const root = await crypto.subtle.importKey("raw", bits, "HKDF", false, ["deriveKey"]);
  // a new key every time, so the nonce may stay the same
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: once, info: utf.encode("meganotes-name-1") }, root, { name: "AES-GCM", length: 256 }, false, [use]);
}
const gcm = () => ({ name: "AES-GCM", iv: new Uint8Array(12) });

/** mark | one-time public key | AES-256-GCM */
export async function sealFor(pub: string, plain: Bytes): Promise<Bytes> {
  const to = Uint8Array.from(atob(pub), (c) => c.charCodeAt(0));
  const once = (await crypto.subtle.generateKey(CURVE, false, ["deriveBits"])) as CryptoKeyPair;
  const mine = new Uint8Array(await crypto.subtle.exportKey("raw", once.publicKey));
  const box = new Uint8Array(await crypto.subtle.encrypt(gcm(), await shared(once.privateKey, to, mine, "encrypt"), plain));
  const out = new Uint8Array(1 + POINT + box.length);
  out[0] = MARK;
  out.set(mine, 1);
  out.set(box, 1 + POINT);
  return out;
}

/** null if it is another kind of note. */
export async function openFor(priv: JsonWebKey, packet: Bytes): Promise<Bytes | null> {
  if (packet[0] !== MARK) return null;
  const other = packet.slice(1, 1 + POINT);
  const own = await crypto.subtle.importKey("jwk", priv, CURVE, false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.decrypt(gcm(), await shared(own, other, other, "decrypt"), packet.slice(1 + POINT)));
}
