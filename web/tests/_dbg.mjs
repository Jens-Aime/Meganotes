import { tidy } from "../src/ink/tidy.ts";
const wave = (x, y, m) => Array.from({ length: 41 }, (_, i) => [x + i * 1.5, y + i * 1.5 * m + 6 * Math.cos(i * 0.785), 0.5]);
const l = []; for (const [k, m] of [[0, 0.09], [1, -0.07]]) for (let w = 0; w < 4; w++) l.push({ id: k + "" + w, kind: "pen", points: wave(180 + k * 8 + w * 85, 300 + k * 66 + w * 85 * m, m) });
const m = tidy(l, Array.from({ length: 30 }, (_, i) => i * 24));
for (const s of l) { const f = (q) => Math.max(...q.points.map((p) => p[1])).toFixed(1); console.log(s.id, f(s), f(m.get(s.id)), m.get(s.id).points.filter((_, i) => i % 8 === 0).map((p) => p[1].toFixed(1)).join(" ")); }
