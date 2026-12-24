// Web Push: a message on the device although the app is closed (RFC 8030, 8188, 8291, 8292).
// The server only knows "somebody wrote in this room"; the device itself knows the title of
// the notebook and the names, see web/public/sw.js.
import { createCipheriv, createECDH, createHash, createPrivateKey, generateKeyPairSync, hkdfSync, randomBytes, sign } from "node:crypto";

/** Only the push services of the browsers: otherwise anybody could make this server call any address. */
const SERVICES = /^(?:[a-z0-9-]+\.)*push\.apple\.com$|^fcm\.googleapis\.com$|^updates\.push\.services\.mozilla\.com$|^[a-z0-9-]+\.notify\.windows\.com$/;
export function serviceUrl(text) {
  if (typeof text !== "string" || text.length > 1000 || !URL.canParse(text)) return null;
  const u = new URL(text);
  return u.protocol === "https:" && !u.port && !u.username && !u.password && !u.hash && SERVICES.test(u.hostname) ? u : null;
}

const raw = (text, bytes) => {
  const b = typeof text === "string" && /^[\w-]{1,120}$/.test(text) ? Buffer.from(text, "base64url") : null;
  return b?.length === bytes ? b : null;
};
/** What a browser hands out when it subscribes, or null if something is wrong with it. */
export function cleanSubscription(v) {
  const p256dh = raw(v?.keys?.p256dh, 65);
  const auth = raw(v?.keys?.auth, 16);
  const url = serviceUrl(v?.endpoint);
  if (!url || !p256dh || p256dh[0] !== 4 || !auth) return null;
  try {
    createECDH("prime256v1").setPrivateKey(randomKey()).computeSecret(p256dh); // is it on the curve?
  } catch {
    return null;
  }
  return { endpoint: url.href, p256dh: p256dh.toString("base64url"), auth: auth.toString("base64url") };
}
function randomKey() {
  const e = createECDH("prime256v1");
  e.generateKeys();
  return e.getPrivateKey();
}

/** Short name of a device, so it can say "I'm open right now" without repeating its address. */
export const deviceOf = (endpoint) => createHash("sha256").update(endpoint).digest("hex").slice(0, 32);

export function encrypt(text, { p256dh, auth }, { salt = randomBytes(16), key = randomKey() } = {}) {
  const theirs = Buffer.from(p256dh, "base64url");
  const ecdh = createECDH("prime256v1");
  ecdh.setPrivateKey(key);
  const ours = ecdh.getPublicKey();
  const hkdf = (secret, salty, info, n) => Buffer.from(hkdfSync("sha256", secret, salty, info, n));
  const secret = hkdf(ecdh.computeSecret(theirs), Buffer.from(auth, "base64url"), Buffer.concat([Buffer.from("WebPush: info\0"), theirs, ours]), 32);
  const c = createCipheriv("aes-128-gcm", hkdf(secret, salt, "Content-Encoding: aes128gcm\0", 16), hkdf(secret, salt, "Content-Encoding: nonce\0", 12));
  const head = Buffer.concat([salt, Buffer.from([0, 0, 16, 0, ours.length]), ours]);
  return Buffer.concat([head, c.update(text), c.update(Buffer.from([2])), c.final(), c.getAuthTag()]);
}

export function newKeys() {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  return privateKey.export({ format: "jwk" });
}
/** `jwk`: the key pair browsers know this server by. `contact`: the address of the app. */
export function openPush(jwk, contact, post = fetch) {
  const key = createPrivateKey({ key: jwk, format: "jwk" });
  const pub = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, "base64url"), Buffer.from(jwk.y, "base64url")]).toString("base64url");
  const part = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const pass = (aud) => {
    const body = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: contact })}`;
    return `${body}.${sign("sha256", Buffer.from(body), { key, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
  };
  return {
    key: pub,
    /** "ok", "gone" (the device doesn't want any more) or "failed" */
    async send(sub, data, topic) {
      const url = serviceUrl(sub.endpoint);
      if (!url) return "gone";
      try {
        const r = await post(url, {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(10_000),
          headers: { authorization: `vapid t=${pass(url.origin)}, k=${pub}`, "content-encoding": "aes128gcm", "content-type": "application/octet-stream", ttl: "14400", urgency: "normal", ...(topic ? { topic } : {}) },
          body: encrypt(JSON.stringify(data), sub),
        });
        await r.body?.cancel();
        if (!r.ok && r.status !== 404 && r.status !== 410) console.error("Push:", url.hostname, r.status);
        return r.ok ? "ok" : r.status === 404 || r.status === 410 ? "gone" : "failed";
      } catch (e) {
        console.error("Push:", url.hostname, e?.name);
        return "failed";
      }
    },
  };
}
