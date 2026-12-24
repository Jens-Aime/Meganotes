import { useEffect, useRef, useState } from "react";
import qrcode from "qrcode-generator";

/** Always dark on white with a margin: some cameras can't read it otherwise. */
export function Qr({ value, label }: { value: string; label: string }) {
  const q = qrcode(0, "M");
  q.addData(value);
  q.make();
  const n = q.getModuleCount();
  let d = "";
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x + 3} ${y + 3}h1v1h-1z`;
  return (
    <svg className="qr" viewBox={`0 0 ${n + 6} ${n + 6}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <rect width="100%" height="100%" fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}

/** The camera, until it sees a QR code that `onRead` accepts. */
export function Scanner({ onRead, onError }: { onRead: (text: string) => boolean; onError: (message: string) => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [on, setOn] = useState(false);
  const cb = useRef({ onRead, onError });
  cb.current = { onRead, onError };
  useEffect(() => {
    let alive = true;
    let stream: MediaStream | null = null;
    let timer = 0;
    void (async () => {
      try {
        const [{ default: jsQR }, s] = await Promise.all([
          import("jsqr"),
          navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1280 } } }),
        ]);
        stream = s;
        const v = ref.current;
        if (!alive || !v) return s.getTracks().forEach((t) => t.stop());
        v.srcObject = s;
        await v.play();
        setOn(true);
        const c = document.createElement("canvas");
        const ctx = c.getContext("2d", { willReadFrequently: true })!;
        const look = () => {
          if (!alive) return;
          if (v.videoWidth) {
            const k = Math.min(1, 640 / Math.max(v.videoWidth, v.videoHeight));
            c.width = Math.round(v.videoWidth * k);
            c.height = Math.round(v.videoHeight * k);
            ctx.drawImage(v, 0, 0, c.width, c.height);
            const hit = jsQR(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height, { inversionAttempts: "dontInvert" });
            if (hit?.data && cb.current.onRead(hit.data)) return;
          }
          timer = window.setTimeout(look, 150);
        };
        look();
      } catch (e) {
        if (!alive) return;
        const name = (e as DOMException)?.name;
        cb.current.onError(name === "NotAllowedError" ? "Meganotes darf die Kamera nicht benutzen. Das änderst du in den iPad-Einstellungen." : "Die Kamera ist gerade nicht verfügbar.");
      }
    })();
    return () => {
      alive = false;
      clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);
  return (
    <div className={"scanner" + (on ? " on" : "")}>
      <video ref={ref} playsInline muted aria-label="Kamera" />
    </div>
  );
}
