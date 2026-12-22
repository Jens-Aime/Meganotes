import { useLayoutEffect, useRef, type ReactNode } from "react";
import { drawFormula, formulaBox } from "../ink/formula";

/** $…$ is a formula; "$5 und $6" is not. */
const MATH = /\$(?!\s)([^$]{1,2000}?)(?<!\s)\$(?!\d)/g;
export const hasMath = (s: string) => s.search(MATH) >= 0;

/** Text with formulas between dollar signs, as on a flashcard. */
export function Rich({ text, size = 18, max = 420 }: { text: string; size?: number; max?: number }) {
  const parts: ReactNode[] = [];
  let at = 0;
  for (const m of text.matchAll(MATH)) {
    parts.push(text.slice(at, m.index), <Formula key={m.index} src={m[1]} size={size} max={max} />);
    at = m.index + m[0].length;
  }
  return parts.length ? [...parts, text.slice(at)] : text;
}

/** A typeset formula in the interface, in the colour of the text around it. */
export function Formula({ src, size = 18, max }: { src: string; size?: number; max?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const b = formulaBox(src);
  const s = max ? Math.min(size, max / b.w) : size;
  const pad = 2;
  const [w, h] = [Math.ceil(b.w * s) + pad * 2, Math.ceil((b.up + b.down) * s) + pad * 2];
  useLayoutEffect(() => {
    const c = ref.current!;
    const k = Math.max(2, devicePixelRatio);
    c.width = w * k;
    c.height = h * k;
    const ctx = c.getContext("2d")!;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    drawFormula(ctx, b, pad, pad + b.up * s, s, getComputedStyle(c).color);
  });
  return <canvas ref={ref} className="formula" role="img" aria-label={src} style={{ width: w, height: h, verticalAlign: -(b.down * s + pad) }} />;
}
