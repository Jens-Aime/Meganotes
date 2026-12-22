// Sending a notebook as a link. It is encrypted on this device; the key is the part of
// the link behind the "#", which never reaches the server.
import { deriveKeys, newCode, open, readCode, seal, TooNew } from "../sync/codec";
import { refreshAccount, getAccount, setAccount } from "../tutor/account";
import { heftSize, makeHeft, packHeft, readHeft, wasSent, type Heft } from "./heft";

const SALT = "meganotes-share-1";
const NAME = "heft";
const LENGTH = 16; // 80 bits; the server can only be asked, not searched
const MAX = 58 * 1024 * 1024;
const MAX_UNPACKED = 400 * 1024 * 1024;
const KEY = "meganotes.links.v1";

export const showLinkCode = (code: string) => code.match(/.{4}/g)!.join("-");
export const linkFor = (code: string) => `${new URL("./", document.baseURI).href.split("#")[0]}#heft=${showLinkCode(code)}`;
/** From a whole link or only the code. */
export const readLink = (text: string) => readCode(/heft=([\w-]+)/i.exec(text)?.[1] ?? text, LENGTH);

/** The person has to sign in before they can send links. */
export class SignInNeeded extends Error {}

export interface SentLink {
  code: string;
  secret: string;
  notebookId: string;
  at: number;
  until: number;
}

function links(): SentLink[] {
  try {
    const l = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(l) ? l.filter((x) => typeof x?.code === "string" && x.until > Date.now()) : [];
  } catch {
    return [];
  }
}
function store(l: SentLink[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(l.slice(-200)));
  } catch {
    /* the link works all the same */
  }
}
export const sentLinks = (notebookId: string) => links().filter((l) => l.notebookId === notebookId).sort((a, b) => b.at - a.at);

export const sha = async (s: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((x) => x.toString(16).padStart(2, "0")).join("");

async function call(id: string, init: RequestInit = {}) {
  let r: Response;
  try {
    r = await fetch(`./api/share/${id}`, { cache: "no-store", ...init });
  } catch {
    throw new Error("Keine Verbindung. Bist du online?");
  }
  if (r.ok) return r;
  if (r.status === 401) {
    setAccount({ maySend: false });
    throw new SignInNeeded();
  }
  throw new Error((await r.json().catch(() => null))?.error ?? "Das hat nicht geklappt. Bitte versuch es noch einmal.");
}

async function maySend() {
  await refreshAccount();
  // asked first: nobody should wait for an upload that is then refused
  if (!getAccount().maySend) throw new SignInNeeded();
}

/** Something small beside a notebook, e.g. pictures of its pages; `name` says what it is. */
export async function leave(name: string, plain: Uint8Array<ArrayBuffer>): Promise<{ code: string; secret: string; until: number }> {
  await maySend();
  const code = newCode(LENGTH);
  const secret = newCode();
  const keys = await deriveKeys(code, SALT);
  const r = await call(keys.vault, { method: "PUT", body: await seal(keys, name, plain, false), headers: { "content-type": "application/octet-stream", "x-kill": await sha(secret) } });
  return { code, secret, until: (await r.json()).until };
}
/** null if it is no longer there */
export async function fetchLeft(name: string, code: string, max: number): Promise<Uint8Array<ArrayBuffer> | null> {
  const keys = await deriveKeys(code, SALT);
  const r = await fetch(`./api/share/${keys.vault}`, { cache: "no-store" });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error();
  return open(keys, name, new Uint8Array(await r.arrayBuffer()), max);
}

export async function sendLink(notebookId: string): Promise<SentLink> {
  await maySend();
  const h = await makeHeft(notebookId);
  const tooBig = () => new Error("Das Heft ist für einen Link zu groß. Schick es als Datei.");
  if (heftSize(h) > MAX) throw tooBig();
  const code = newCode(LENGTH);
  const secret = newCode();
  const keys = await deriveKeys(code, SALT);
  const body = await seal(keys, NAME, await packHeft(h));
  if (body.length > MAX) throw tooBig();
  const r = await call(keys.vault, { method: "PUT", body, headers: { "content-type": "application/octet-stream", "x-kill": await sha(secret) } });
  const link: SentLink = { code, secret, notebookId, at: Date.now(), until: (await r.json()).until };
  store([...links(), link]);
  await wasSent(h);
  return link;
}

export async function fetchLink(code: string): Promise<Heft> {
  const keys = await deriveKeys(code, SALT);
  const r = await call(keys.vault);
  let packet: Uint8Array<ArrayBuffer>;
  try {
    packet = new Uint8Array(await r.arrayBuffer());
  } catch {
    throw new Error("Die Verbindung ist abgebrochen. Bitte versuch es noch einmal.");
  }
  setAccount({ maySend: true });
  try {
    return readHeft(await open(keys, NAME, packet, MAX_UNPACKED));
  } catch (e) {
    if (e instanceof TooNew) throw new Error("Dieses Heft braucht eine neuere Version von Meganotes. Lade die App neu.");
    throw e instanceof DOMException ? new Error("Das Heft ist beschädigt.") : e;
  }
}

export async function deleteLink(l: Pick<SentLink, "code" | "secret">) {
  await call((await deriveKeys(l.code, SALT)).vault, { method: "DELETE", headers: { "x-kill": l.secret } });
  store(links().filter((x) => x.code !== l.code));
}
