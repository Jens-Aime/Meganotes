// The own week as a picture in the format of a story, to be shown wherever one likes. It holds
// numbers only: no names of notebooks, subjects or friends.

const W = 1080,
  H = 1920;
const FONT = "Inter, -apple-system, system-ui, sans-serif";
const DAYS = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];

export interface WeekFacts {
  /** e.g. "15.–21. Dezember" */
  when: string;
  /** milliseconds of each day, Monday first */
  days: number[];
  goal: number;
  streak: number;
  /** minutes of every round that was seen through */
  plants: number[];
}

export function drawWeek(ctx: CanvasRenderingContext2D, f: WeekFacts) {
  const text = (t: string, x: number, y: number, size: number, o: { weight?: number; color?: string; align?: CanvasTextAlign } = {}) => {
    ctx.font = `${o.weight ?? 600} ${size}px ${FONT}`;
    ctx.fillStyle = o.color ?? "#fff";
    ctx.textAlign = o.align ?? "center";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(t, x, y);
  };
  const round = (x: number, y: number, w: number, h: number, r: number) => {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, Math.min(r, h / 2, w / 2));
    ctx.fill();
  };
  const sky = ctx.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, "#2c3170");
  sky.addColorStop(0.55, "#4a5bd4");
  sky.addColorStop(1, "#8a4fd0");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);

  text("Meine Lernwoche", W / 2, 300, 76, { weight: 800 });
  text(f.when, W / 2, 366, 38, { weight: 500, color: "rgba(255,255,255,.75)" });
  const min = Math.round(f.days.reduce((a, b) => a + b, 0) / 60_000);
  const [big, unit] = min < 60 ? [String(min), "Minuten"] : [(min / 60).toFixed(min % 60 && min < 600 ? 1 : 0).replace(".", ","), min === 60 ? "Stunde" : "Stunden"];
  text(big, W / 2, 660, 260, { weight: 800 });
  text(unit, W / 2, 780, 54, { weight: 600, color: "rgba(255,255,255,.85)" });

  // the days
  const top = Math.max(f.goal * 1.15, ...f.days, 1);
  const [x0, y0, hgt, step] = [150, 1160, 300, 130];
  f.days.forEach((ms, i) => {
    const h = Math.max(ms ? 26 : 10, (hgt * ms) / top);
    ctx.fillStyle = !ms ? "rgba(255,255,255,.18)" : ms >= f.goal ? "#ffd257" : "rgba(255,255,255,.85)";
    round(x0 + i * step - 32, y0 - h, 64, h, 24);
    text(DAYS[i], x0 + i * step, y0 + 56, 34, { weight: 600, color: "rgba(255,255,255,.8)" });
  });

  if (f.streak > 1) {
    const t = `🔥 ${f.streak} Tage in Folge`;
    ctx.font = `700 44px ${FONT}`;
    const w = ctx.measureText(t).width + 80;
    ctx.fillStyle = "rgba(255,255,255,.16)";
    round(W / 2 - w / 2, 1286, w, 88, 44);
    text(t, W / 2, 1346, 44, { weight: 700 });
  }

  // what has grown
  const hill = (x: number, k: number) => 1560 + k * 60 + Math.sin(x / 190 + k * 2) * 16;
  ["#6fb98a", "#4f9d6e"].forEach((c, k) => {
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let x = 0; x <= W; x += 20) ctx.lineTo(x, hill(x, k));
    ctx.lineTo(W, H);
    ctx.fill();
    const mine = f.plants.slice(-24).filter((_, i) => i % 2 === k);
    mine.forEach((m, i) => {
      const x = ((i + 0.5 + k * 0.25) * W) / Math.max(mine.length + 0.3, 3);
      text(m < 20 ? "🌼" : m < 40 ? "🌷" : m < 75 ? "🌳" : "🌲", x, hill(x, k) + 12, 74 + k * 12);
    });
  });
  text("Meganotes", W / 2, 1800, 52, { weight: 800 });
  text(location.host, W / 2, 1852, 32, { weight: 500, color: "rgba(255,255,255,.85)" });
}

export async function weekPicture(f: WeekFacts): Promise<File> {
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  await document.fonts?.ready;
  drawWeek(c.getContext("2d")!, f);
  const blob = await new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("Das Bild ließ sich nicht erzeugen."))), "image/png"));
  c.width = c.height = 0;
  return new File([blob], "Meine Lernwoche.png", { type: "image/png" });
}
