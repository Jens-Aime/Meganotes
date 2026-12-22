import { test } from "node:test";
import assert from "node:assert/strict";
import { clean, convex, findSheet, perspective, sheetSize, straighten, trueRatio, turnQuad, WHOLE } from "../src/model/scan.ts";

/** a white sheet with dark lines on a brown table, darker to the right */
function photo(w, h, quad, { table = [120, 85, 60], paper = [235, 232, 225], shade = 0.35 } = {}) {
  const data = new Uint8ClampedArray(w * h * 4);
  const [a, b, c, d, e, f, g, k] = perspective(quad);
  const det3 = (m) => m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
  const M = [a, b, c, d, e, f, g, k, 1], D = det3(M);
  const inv = [e - f * k, c * k - b, b * f - c * e, f * g - d, a - c * g, c * d - a * f, d * k - e * g, b * g - a * k, a * e - b * d].map((v) => v / D);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [X, Y] = [(x + 0.5) / w, (y + 0.5) / h];
      const z = inv[6] * X + inv[7] * Y + inv[8];
      const [u, v] = [(inv[0] * X + inv[1] * Y + inv[2]) / z, (inv[3] * X + inv[4] * Y + inv[5]) / z];
      const on = u >= 0 && u <= 1 && v >= 0 && v <= 1;
      const ink = on && u > 0.1 && u < 0.9 && v > 0.1 && v < 0.9 && (v * 20) % 1 < 0.18;
      const light = 1 - shade * X;
      const col = ink ? [40, 40, 60] : on ? paper : table;
      data.set([...col.map((q) => q * light), 255], (y * w + x) * 4);
    }
  return { width: w, height: h, data };
}
const near = (a, b, by) => a.forEach((p, i) => p.forEach((v, j) => assert.ok(Math.abs(v - b[i][j]) < by, `${JSON.stringify(a)} statt ${JSON.stringify(b)}`)));

test("findet das Blatt", () => {
  for (const q of [
    [[0.2, 0.15], [0.8, 0.12], [0.88, 0.9], [0.12, 0.85]],
    [[0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9]],
    [[0.3, 0.1], [0.92, 0.22], [0.75, 0.93], [0.08, 0.8]],
  ]) near(findSheet(photo(180, 240, q)), q, 0.03);
});

test("kein Blatt: dann das ganze Bild", () => {
  const flat = photo(120, 160, WHOLE, { shade: 0 });
  for (let i = 0; i < flat.data.length; i++) if (i % 4 < 3) flat.data[i] = 200;
  assert.equal(findSheet(flat), null);
  let s = 1;
  for (let i = 0; i < flat.data.length; i++) flat.data[i] = (s = (s * 48271) % 2147483647) % 256;
  assert.equal(findSheet(flat), null);
  assert.equal(findSheet({ width: 1, height: 1, data: new Uint8ClampedArray(4) }), null);
});

test("entzerrt: die Ecken landen in den Ecken, Linien werden gerade", () => {
  const q = [[0.2, 0.15], [0.8, 0.12], [0.88, 0.9], [0.12, 0.85]];
  const p = straighten(photo(360, 480, q, { shade: 0 }), q, 200, 283);
  const at = (x, y) => p.data[(Math.round(y * 283) * 200 + Math.round(x * 200)) * 4];
  for (const [x, y] of [[0.03, 0.03], [0.96, 0.03], [0.96, 0.96], [0.03, 0.96]]) assert.ok(at(x, y) > 220, `${x} ${y}: ${at(x, y)}`);
  // the third line has the same height on the left and on the right
  for (const x of [0.15, 0.5, 0.85]) assert.ok(at(x, 0.254) < 90 && at(x, 0.28) > 200, `Linie bei ${x}: ${at(x, 0.254)} ${at(x, 0.28)}`);
});

test("Schatten weg, Schrift bleibt dunkel", () => {
  for (const look of ["page", "grey"]) {
    const p = clean(photo(300, 400, WHOLE, { shade: 0.5 }), look);
    const at = (x, y) => p.data[(Math.round(y * 400) * 300 + Math.round(x * 300)) * 4];
    for (const x of [0.12, 0.5, 0.88]) assert.ok(at(x, 0.53) > 245 && at(x, 0.507) < 70, `${look} ${x}: ${at(x, 0.53)} ${at(x, 0.507)}`);
  }
  for (const [w, h] of [[1, 1], [7, 300], [300, 5]]) clean({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(180) }, "page");
});

test("Größe und Drehen", () => {
  const q = [[0.2, 0.15], [0.8, 0.12], [0.88, 0.9], [0.12, 0.85]];
  const s = sheetSize(q, 1500, 2000, 1000);
  assert.ok(Math.abs(s.height / s.width - Math.SQRT2) < 0.01 && s.height === 1000);
  assert.deepEqual(sheetSize(WHOLE, 400, 300, 1000), { width: 400, height: 300 });
  let t = q;
  for (let i = 0; i < 4; i++) assert.ok(convex((t = turnQuad(t))));
  near(t, q, 1e-9);
  assert.ok(!convex([[0, 0], [1, 1], [1, 0], [0, 1]]));
});

test("die Form des Blatts, auch schräg von der Seite", () => {
  const W = 3000, H = 4000, f = 3200;
  for (const [rx, ry, rz] of [[0, 0, 0], [0.4, 0, 0], [0, 0.5, 0.1], [0.45, 0.2, -0.15], [0.3, -0.4, 0.3], [-0.5, 0.1, 0]])
    for (const [w, h] of [[2.1, 2.97], [2.97, 2.1], [2, 2]]) {
      const corner = ([x, y]) => {
        [x, y] = [x * w / 2, y * h / 2];
        [x, y] = [x * Math.cos(rz) - y * Math.sin(rz), x * Math.sin(rz) + y * Math.cos(rz)];
        let z = y * Math.sin(rx); y *= Math.cos(rx);
        [x, z] = [x * Math.cos(ry) + z * Math.sin(ry), 6 - x * Math.sin(ry) + z * Math.cos(ry)];
        return [0.5 + (f * x) / z / W, 0.5 + (f * y) / z / H];
      };
      const r = trueRatio([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(corner), W, H);
      assert.ok(Math.abs(r / (w / h) - 1) < 0.02, `${[rx, ry, rz]} ${w}×${h}: ${r}`);
    }
  assert.equal(trueRatio([[0.2, 0.3], [0.7, 0.3], [0.7, 0.8], [0.2, 0.8]], 1000, 500).toFixed(6), "2.000000");
});
