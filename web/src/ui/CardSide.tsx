import { useEffect, useState } from "react";
import type { Card } from "../model/types";

/** A picture with the parts that stay covered until the answer is shown. */
export function Picture({ blob, cover, open }: { blob: Blob; cover?: Card["cover"]; open?: boolean }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  if (!url) return null;
  return (
    <span className={"picture" + (open ? " open" : "")}>
      <img src={url} alt="Ausschnitt aus dem Heft" />
      {cover?.map(([x, y, w, h], i) => <i key={i} style={{ left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` }} />)}
    </span>
  );
}

export function Side({ card, side, open }: { card: Pick<Card, "front" | "back" | "image" | "imageSide" | "cover">; side: "front" | "back"; open?: boolean }) {
  return (
    <>
      {card.image && (card.imageSide ?? "front") === side && <Picture blob={card.image} cover={card.cover} open={open} />}
      {card[side] && <p>{card[side]}</p>}
    </>
  );
}
