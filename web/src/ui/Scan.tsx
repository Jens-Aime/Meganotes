import { useEffect, useRef, useState } from "react";
import { prepareCanvas } from "../ink/items";
import { uid } from "../model/ids";
import { clean, convex, findSheet, sheetSize, straighten, turnQuad, WHOLE, type Corner, type Look, type Quad } from "../model/scan";
import { imagesPdf } from "../pdf/images";
import { Icon } from "./icons";
import { Dialog } from "./Menu";
import { errorOf, tell } from "./ask";

interface Shot {
  id: string;
  photo: HTMLCanvasElement;
  quad: Quad;
  look: Look;
}
const LOOKS: [Look, string][] = [
  ["page", "Blatt"],
  ["photo", "Foto"],
  ["grey", "Schwarzweiß"],
];
const MAX_PHOTO = 2800;
const MAX_PAGE = 2200;

const pixels = (c: HTMLCanvasElement) => c.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, c.width, c.height);
function smaller(c: HTMLCanvasElement, max: number) {
  const s = Math.min(1, max / Math.max(c.width, c.height));
  const out = document.createElement("canvas");
  out.width = Math.max(1, Math.round(c.width * s));
  out.height = Math.max(1, Math.round(c.height * s));
  const ctx = out.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(c, 0, 0, out.width, out.height);
  return out;
}
/** What is between the corners, straightened. */
function cut(photo: HTMLCanvasElement, quad: Quad, look: Look, max: number) {
  const size = sheetSize(quad, photo.width, photo.height, max);
  const p = clean(straighten(pixels(photo), quad, size.width, size.height), look);
  const out = document.createElement("canvas");
  out.width = p.width;
  out.height = p.height;
  out.getContext("2d")!.putImageData(new ImageData(p.data as Uint8ClampedArray<ArrayBuffer>, p.width, p.height), 0, 0);
  return out;
}
const toBlob = (c: HTMLCanvasElement, type: string) => new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("Das Bild ist zu groß."))), type, 0.86));
const breathe = () => new Promise((ok) => setTimeout(ok, 20));

/** Photos of sheets become the pages of a PDF. If `onDone` says false, nothing is lost: the dialog stays. */
export function ScanDialog({ files, onDone, onClose }: { files: File[]; onDone: (pdf: File) => Promise<unknown>; onClose: () => void }) {
  const [shots, setShots] = useState<Shot[]>([]);
  const [at, setAt] = useState(0);
  const [busy, setBusy] = useState(true);
  const more = useRef<HTMLInputElement>(null);

  const add = async (list: File[]) => {
    setBusy(true);
    for (const f of list) {
      try {
        const photo = await prepareCanvas(f, MAX_PHOTO);
        const quad = findSheet(pixels(smaller(photo, 240)));
        setShots((s) => [...s, { id: uid(), photo, quad: quad ?? WHOLE, look: "page" }]);
        setAt(1e9); // the newest
      } catch {
        await tell("Das ist kein Bild", `„${f.name}“ lässt sich nicht öffnen.`);
      }
      await breathe();
    }
    setBusy(false);
  };
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void add(files);
  });

  const i = Math.min(at, shots.length - 1);
  const shot = shots[i];
  const set = (patch: Partial<Shot>) => setShots((s) => s.map((x, k) => (k === i ? { ...x, ...patch } : x)));

  const finish = async () => {
    setBusy(true);
    try {
      const pages: Blob[] = [];
      for (const s of shots) {
        await breathe();
        pages.push(await toBlob(cut(s.photo, s.quad, s.look, MAX_PAGE), "image/jpeg"));
      }
      const day = new Date().toLocaleDateString("de-DE", { day: "numeric", month: "long" });
      const done = await onDone(new File([await imagesPdf(pages)], `Scan ${day}.pdf`, { type: "application/pdf" }));
      if (done !== false) return onClose();
      setBusy(false);
    } catch (e) {
      void tell("Das hat nicht geklappt", errorOf(e));
      setBusy(false);
    }
  };

  return (
    <Dialog
      title="Scannen"
      wide
      onClose={onClose}
      footer={
        <button className="link strong" disabled={busy || !shots.length} onClick={() => void finish()}>
          Fertig
        </button>
      }
    >
      {shot ? <Cropper key={shot.id} photo={shot.photo} quad={shot.quad} look={shot.look} onQuad={(quad) => set({ quad })} /> : <div className="scan-wait">{busy && <i />}</div>}
      {shot && (
        <div className="scan-tools">
          <div className="seg">
            {LOOKS.map(([l, name]) => (
              <button key={l} className={"seg-btn" + (l === shot.look ? " active" : "")} aria-pressed={l === shot.look} onClick={() => set({ look: l })}>
                {name}
              </button>
            ))}
          </div>
          <button className="icon-btn" aria-label="Drehen" onClick={() => set({ photo: turned(shot.photo), quad: turnQuad(shot.quad), id: uid() })}>
            <Icon.turn />
          </button>
          <button
            className="icon-btn"
            aria-label="Aufnahme löschen"
            onClick={() => {
              if (shots.length === 1) return onClose();
              setShots(shots.filter((_, k) => k !== i));
              setAt(Math.max(0, i - 1));
            }}
          >
            <Icon.trash />
          </button>
        </div>
      )}
      <div className="scan-shots">
        {shots.map((s, k) => (
          <button key={s.id} className={k === i ? "active" : ""} aria-label={`Aufnahme ${k + 1}`} aria-pressed={k === i} onClick={() => setAt(k)}>
            <Picture source={s.photo} max={120} />
          </button>
        ))}
        <button className="scan-add" aria-label="Weitere Aufnahme" disabled={busy} onClick={() => more.current?.click()}>
          <Icon.camera />
        </button>
      </div>
      <input
        ref={more}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          void add([...(e.target.files ?? [])]);
          e.target.value = "";
        }}
      />
    </Dialog>
  );
}

/** Cuts a picture that is already on the page. `quad` says which part is left. */
export function CropDialog({ file, onDone, onClose }: { file: Blob; onDone: (r: { blob: Blob; width: number; height: number; quad: Quad }) => Promise<void> | void; onClose: () => void }) {
  const [photo, setPhoto] = useState<HTMLCanvasElement | null>(null);
  const [quad, setQuad] = useState<Quad>(WHOLE);
  useEffect(() => {
    let alive = true;
    prepareCanvas(file, MAX_PHOTO).then(
      (c) => alive && setPhoto(c),
      () => alive && (void tell("Das Bild lässt sich nicht öffnen."), onClose()),
    );
    return () => void (alive = false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file]);
  return (
    <Dialog
      title="Zuschneiden"
      wide
      onClose={onClose}
      footer={
        <button
          className="link strong"
          disabled={!photo}
          onClick={async () => {
            const c = cut(photo!, quad, "photo", MAX_PHOTO);
            await onDone({ blob: await toBlob(c, file.type === "image/png" ? "image/png" : "image/jpeg"), width: c.width, height: c.height, quad });
            onClose();
          }}
        >
          Fertig
        </button>
      }
    >
      {photo ? <Cropper photo={photo} quad={quad} look="photo" onQuad={setQuad} /> : <div className="scan-wait" />}
    </Dialog>
  );
}

function turned(c: HTMLCanvasElement) {
  const out = document.createElement("canvas");
  out.width = c.height;
  out.height = c.width;
  const ctx = out.getContext("2d")!;
  ctx.translate(c.height, 0);
  ctx.rotate(Math.PI / 2);
  ctx.drawImage(c, 0, 0);
  return out;
}

function Picture({ source, max }: { source: HTMLCanvasElement; max: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const small = smaller(source, max);
    const c = ref.current!;
    c.width = small.width;
    c.height = small.height;
    c.getContext("2d")!.drawImage(small, 0, 0);
  }, [source, max]);
  return <canvas ref={ref} />;
}

/** The photo with its corners to pull, and beside it what comes out. */
function Cropper({ photo, quad, look, onQuad }: { photo: HTMLCanvasElement; quad: Quad; look: Look; onQuad: (q: Quad) => void }) {
  const stage = useRef<HTMLDivElement>(null);
  const result = useRef<HTMLCanvasElement>(null);
  const loupe = useRef<HTMLCanvasElement>(null);
  /** corners being moved: one, or the two of an edge */
  const drag = useRef<{ id: number; which: number[]; from: Corner; quad: Quad } | null>(null);
  const [held, setHeld] = useState<number[] | null>(null);
  const small = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (held) return;
    small.current ??= smaller(photo, 1000);
    const c = cut(small.current, quad, look, 560);
    const r = result.current!;
    r.width = c.width;
    r.height = c.height;
    r.getContext("2d")!.drawImage(c, 0, 0);
  }, [photo, quad, look, held]);

  // the finger covers the corner: show it bigger beside
  useEffect(() => {
    const c = loupe.current;
    if (!c || held?.length !== 1) return;
    const [x, y] = quad[held[0]];
    const ctx = c.getContext("2d")!;
    const n = c.width;
    const part = Math.max(photo.width, photo.height) * 0.1;
    ctx.fillStyle = "#222";
    ctx.fillRect(0, 0, n, n);
    ctx.drawImage(photo, x * photo.width - part / 2, y * photo.height - part / 2, part, part, 0, 0, n, n);
    ctx.strokeStyle = "#3478f6";
    ctx.lineWidth = 4;
    ctx.beginPath();
    for (const k of [held[0] + 1, held[0] + 3]) {
      const [a, b] = quad[k % 4];
      ctx.moveTo(n / 2, n / 2);
      ctx.lineTo(n / 2 + ((a - x) * photo.width * n) / part, n / 2 + ((b - y) * photo.height * n) / part);
    }
    ctx.stroke();
  }, [held, quad, photo]);

  const point = (e: React.PointerEvent): Corner => {
    const r = stage.current!.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
  };
  const middle = (k: number): Corner => [(quad[k][0] + quad[(k + 1) % 4][0]) / 2, (quad[k][1] + quad[(k + 1) % 4][1]) / 2];
  const move = (which: number[], base: Quad, dx: number, dy: number) => {
    const next = base.map(([x, y], k): Corner => (which.includes(k) ? [Math.min(1, Math.max(0, x + dx)), Math.min(1, Math.max(0, y + dy))] : [x, y])) as Quad;
    if (convex(next)) onQuad(next);
  };
  const names = ["oben links", "oben rechts", "unten rechts", "unten links"];
  const handle = (which: number[], [x, y]: Corner, name: string) => (
    <button
      key={name}
      className={"scan-handle" + (which.length > 1 ? " edge" : "")}
      style={{ left: `${x * 100}%`, top: `${y * 100}%` }}
      aria-label={name}
      onPointerDown={(e) => {
        if (drag.current) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { id: e.pointerId, which, from: point(e), quad };
        setHeld(which);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (d?.id !== e.pointerId) return;
        const p = point(e);
        move(d.which, d.quad, p[0] - d.from[0], p[1] - d.from[1]);
      }}
      onLostPointerCapture={(e) => {
        if (drag.current?.id !== e.pointerId) return;
        drag.current = null;
        setHeld(null);
      }}
      onKeyDown={(e) => {
        const [dx, dy] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key] ?? [0, 0];
        if (dx || dy) e.preventDefault(), move(which, quad, dx / 100, dy / 100);
      }}
    />
  );

  return (
    <div className="scan-cut">
      <div className="scan-side">
        <div ref={stage} className="scan-stage" style={{ "--ratio": photo.width / photo.height } as React.CSSProperties}>
          <Picture source={photo} max={1400} />
          <svg viewBox="0 0 100 100" preserveAspectRatio="none">
            <path className="out" fillRule="evenodd" d={`M0 0H100V100H0Z M${quad.map(([x, y]) => `${x * 100} ${y * 100}`).join("L")}Z`} />
            <path className="line" d={`M${quad.map(([x, y]) => `${x * 100} ${y * 100}`).join("L")}Z`} />
          </svg>
          {[0, 1, 2, 3].map((k) => handle([k, (k + 1) % 4], middle(k), "Kante " + ["oben", "rechts", "unten", "links"][k]))}
          {quad.map((c, k) => handle([k], c, "Ecke " + names[k]))}
          {held?.length === 1 && <canvas ref={loupe} width={240} height={240} className={"scan-loupe" + (quad[held[0]][0] < 0.5 ? " right" : "")} />}
        </div>
      </div>
      <div className="scan-side out">
        <canvas ref={result} className="scan-result" aria-label="Ergebnis" />
      </div>
    </div>
  );
}
