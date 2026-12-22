import { Dialog } from "../ui/Menu";

/** One tap on a color and it is done. */
export function ColorDialog({ title, colors, value, onPick, onClose }: { title: string; colors: string[]; value?: string; onPick: (c: string) => void; onClose: () => void }) {
  return (
    <Dialog title={title} onClose={onClose}>
      <div className="swatches pick">
        {colors.map((c) => (
          <button key={c} className={"swatch" + (c === value ? " active" : "")} style={{ background: c }} onClick={() => onPick(c)} aria-label={`Farbe ${c}`} aria-pressed={c === value} />
        ))}
      </div>
    </Dialog>
  );
}
