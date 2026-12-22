import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { crc32, readZip, ZipWriter } from "../src/model/zip.ts";

const text = async (e) => (await e.read()).text();
const bytes = (s) => new TextEncoder().encode(s);

test("round trip, names stay apart and harmless", async () => {
  assert.equal(crc32(bytes("123456789")), 0xcbf43926);
  const z = new ZipWriter();
  z.add(["Mathe", "Übung 1"], ".pdf", bytes("eins"));
  z.add(["Mathe", "übung 1"], ".pdf", bytes("zwei"));
  z.add(["..", "a/b:c"], ".pdf", bytes(""));
  const zip = z.finish();
  const got = await readZip(zip);
  assert.deepEqual(got.map((e) => e.path), [["Mathe", "Übung 1.pdf"], ["Mathe", "übung 1 2.pdf"], ["Ohne Namen", "a-b-c.pdf"]]);
  assert.deepEqual(await Promise.all(got.map(text)), ["eins", "zwei", ""]);
  // other programs can read it, too
  const dir = mkdtempSync(join(tmpdir(), "zip-"));
  try {
    writeFileSync(join(dir, "a.zip"), Buffer.from(await zip.arrayBuffer()));
    const names = execFileSync("python3", ["-I", "-c", "import zipfile,sys; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print('|'.join(z.namelist()))", join(dir, "a.zip")]).toString().trim();
    assert.equal(names, "Mathe/Übung 1.pdf|Mathe/übung 1 2.pdf|Ohne Namen/a-b-c.pdf");
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("reads what others packed, and stops at what is broken or evil", async () => {
  const dir = mkdtempSync(join(tmpdir(), "zip-"));
  try {
    mkdirSync(join(dir, "x"));
    const py = `
import zipfile,sys,unicodedata
z=zipfile.ZipFile(sys.argv[1],"w",zipfile.ZIP_DEFLATED)
z.writestr("Uni/"+unicodedata.normalize("NFD","Übungen")+"/Blatt.pdf","hallo "*1000)
z.writestr("__MACOSX/Uni/._Blatt.pdf","x"); z.writestr("Uni/.DS_Store","x"); z.writestr("../../böse.pdf","y"); z.writestr("Uni/leer/","")
z.close()`;
    execFileSync("python3", ["-I", "-c", py, join(dir, "a.zip")]);
    const raw = readFileSync(join(dir, "a.zip"));
    const got = await readZip(new Blob([raw]));
    assert.deepEqual(got.map((e) => e.path), [["Uni", "Übungen", "Blatt.pdf"]].concat([["böse.pdf"]]));
    assert.equal(await text(got[0]), "hallo ".repeat(1000));
    await assert.rejects(readZip(new Blob([raw.subarray(0, raw.length - 30)])));
    await assert.rejects(readZip(new Blob(["kein zip"])));
    // claims to be smaller than it is
    const lie = Buffer.from(raw);
    const at = lie.indexOf(Buffer.from([0x50, 0x4b, 1, 2]));
    lie.writeUInt32LE(10, at + 24);
    await assert.rejects(text((await readZip(new Blob([lie])))[0]));
    for (let i = 0; i < 300; i++) {
      const b = Buffer.from(raw);
      for (let k = 0; k < 4; k++) b[(i * 7919 + k * 104729) % b.length] = (i * 31 + k * 17) & 255;
      try {
        for (const e of await readZip(new Blob([b]))) await e.read().catch(() => {});
      } catch (e) {
        assert.ok(e instanceof Error && !(e instanceof RangeError), String(e));
      }
    }
  } finally {
    rmSync(dir, { recursive: true });
  }
});
