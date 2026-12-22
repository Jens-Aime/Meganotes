// Just enough ZIP to bring a folder full of PDFs along, and to take everything out again.

const EOCD = 0x06054b50,
  CENTRAL = 0x02014b50,
  LOCAL = 0x04034b50;
const FULL = 0xffffffff;
const MAX_FILES = 20_000;
/** one file in it; a few bytes can unpack to gigabytes */
const MAX_FILE = 600 * 1024 * 1024;

export interface ZipEntry {
  /** folders and name, cleaned */
  path: string[];
  size: number;
  read(): Promise<Blob>;
}

const view = async (b: Blob) => new DataView(await b.arrayBuffer());

/** What is in it, without the system's hidden files. Unpacks nothing yet. */
export async function readZip(zip: Blob): Promise<ZipEntry[]> {
  const broken = () => new Error("Die ZIP-Datei ist beschädigt.");
  const from = Math.max(0, zip.size - 65_557);
  const tail = await view(zip.slice(from));
  let at = tail.byteLength - 22;
  while (at >= 0 && tail.getUint32(at, true) !== EOCD) at--;
  if (at < 0) throw broken();
  const count = tail.getUint16(at + 10, true),
    size = tail.getUint32(at + 12, true),
    start = tail.getUint32(at + 16, true);
  if (count === 0xffff || start === FULL) throw new Error("Die ZIP-Datei ist zu groß. Bitte teile sie auf.");
  if (count > MAX_FILES || start + size > zip.size) throw broken();
  const dir = await view(zip.slice(start, start + size));
  const out: ZipEntry[] = [];
  for (let i = 0, p = 0; i < count; i++) {
    if (p + 46 > dir.byteLength || dir.getUint32(p, true) !== CENTRAL) throw broken();
    const flags = dir.getUint16(p + 8, true),
      method = dir.getUint16(p + 10, true),
      packed = dir.getUint32(p + 20, true),
      full = dir.getUint32(p + 24, true),
      n = dir.getUint16(p + 28, true),
      local = dir.getUint32(p + 42, true);
    if (p + 46 + n > dir.byteLength) throw broken();
    const name = new TextDecoder().decode(new Uint8Array(dir.buffer, p + 46, n)).normalize("NFC"); // Apple takes "ä" apart
    p += 46 + n + dir.getUint16(p + 30, true) + dir.getUint16(p + 32, true);
    if (name.endsWith("/")) continue;
    const path = name
      .split(/[/\\]/)
      // eslint-disable-next-line no-control-regex
      .map((s) => s.replace(/[\u0000-\u001f\u007f]/g, "").trim())
      .filter((s) => s && s !== "." && s !== "..");
    if (!path.length || path.some((s) => s.startsWith(".") || s === "__MACOSX")) continue;
    out.push({
      path,
      size: full,
      async read() {
        if (flags & 1) throw new Error("Die ZIP-Datei ist mit einem Passwort geschützt.");
        if (full > MAX_FILE) throw new Error("Die Datei ist zu groß.");
        const h = await view(zip.slice(local, local + 30));
        if (h.byteLength < 30 || h.getUint32(0, true) !== LOCAL) throw broken();
        const begin = local + 30 + h.getUint16(26, true) + h.getUint16(28, true);
        const body = zip.slice(begin, begin + packed);
        if (method === 0) return body;
        if (method !== 8) throw broken();
        const parts: Uint8Array<ArrayBuffer>[] = [];
        let got = 0;
        const reader = body.stream().pipeThrough(new DecompressionStream("deflate-raw") as ReadableWritablePair<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>).getReader();
        for (let r = await reader.read(); !r.done; r = await reader.read()) {
          if ((got += r.value.length) > full) {
            void reader.cancel().catch(() => {});
            throw broken();
          }
          parts.push(r.value);
        }
        if (got !== full) throw broken();
        return new Blob(parts);
      },
    });
  }
  return out;
}

let table: Uint32Array | null = null;
export function crc32(b: Uint8Array) {
  table ??= Uint32Array.from({ length: 256 }, (_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1;
    return n;
  });
  let c = FULL;
  for (let i = 0; i < b.length; i++) c = table[(c ^ b[i]) & 255] ^ (c >>> 8);
  return (c ^ FULL) >>> 0;
}

const safe = (s: string) => s.replace(/[/\\:*?"<>|\u0000-\u001f]/g, "-").replace(/^\.+/, "").trim().slice(0, 100) || "Ohne Namen";

/** Collects files (already compressed ones, like PDFs) into a ZIP. */
export class ZipWriter {
  private parts: BlobPart[] = [];
  private dir: Uint8Array<ArrayBuffer>[] = [];
  private at = 0;
  private names = new Set<string>();

  add(path: string[], ending: string, data: Uint8Array<ArrayBuffer>) {
    const base = path.map(safe).join("/");
    let full = base + ending;
    for (let i = 2; this.names.has(full.toLowerCase()); i++) full = `${base} ${i}${ending}`;
    this.names.add(full.toLowerCase());
    const name = new TextEncoder().encode(full);
    if (this.at + data.length + name.length + 30 >= FULL) throw new Error("Das ist zu viel für eine Datei.");
    const now = new Date();
    const head = (sig: number, extra: number) => {
      const b = new Uint8Array(extra + name.length);
      const v = new DataView(b.buffer);
      v.setUint32(0, sig, true);
      const o = sig === LOCAL ? 4 : 6;
      if (sig === CENTRAL) v.setUint16(4, 20, true);
      v.setUint16(o, 20, true);
      v.setUint16(o + 2, 0x0800, true); // names are UTF-8
      v.setUint16(o + 6, (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1), true);
      v.setUint16(o + 8, ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate(), true);
      v.setUint32(o + 10, crc, true);
      v.setUint32(o + 14, data.length, true);
      v.setUint32(o + 18, data.length, true);
      v.setUint16(o + 22, name.length, true);
      if (sig === CENTRAL) v.setUint32(42, this.at, true);
      b.set(name, extra);
      return b;
    };
    const crc = crc32(data);
    this.dir.push(head(CENTRAL, 46));
    // as a blob, the browser may keep it on the disk
    this.parts.push(head(LOCAL, 30), new Blob([data]));
    this.at += 30 + name.length + data.length;
  }

  get count() {
    return this.dir.length;
  }

  finish() {
    const size = this.dir.reduce((n, d) => n + d.length, 0);
    const v = new DataView(new ArrayBuffer(22));
    v.setUint32(0, EOCD, true);
    v.setUint16(8, this.dir.length, true);
    v.setUint16(10, this.dir.length, true);
    v.setUint32(12, size, true);
    v.setUint32(16, this.at, true);
    return new Blob([...this.parts, ...this.dir, v.buffer], { type: "application/zip" });
  }
}
