import { hasMath, Rich } from "./Formula";
import { useEffect, useState } from "react";
import type { Card } from "../model/types";
import { canSpeak, hush, LANGUAGES, languageOf, setLanguage, speak, type Which } from "../model/voice";
import { Icon } from "./icons";
import { Menu } from "./Menu";
import { tell } from "./ask";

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

/** Reads one side aloud; the first time it asks for the language. */
function Speaker({ deck, side, text }: { deck: string; side: Which; text: string }) {
  const [ask, setAsk] = useState<DOMRect | null>(null);
  useEffect(() => {
    speechSynthesis.getVoices(); // some browsers only start looking for them now
    return () => void hush();
  }, []);
  const say = (code: string) => {
    if (speak(text, code)) return;
    setLanguage(deck, side, null);
    void tell("Keine Stimme gefunden", "Für diese Sprache ist auf dem Gerät keine Stimme installiert.");
  };
  return (
    // inside a card that turns when it is tapped
    <span className="speaker" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        className="icon-btn"
        aria-label="Vorlesen"
        onClick={(e) => {
          const l = languageOf(deck, side);
          if (l) say(l);
          else setAsk(e.currentTarget.getBoundingClientRect());
        }}
      >
        <Icon.speaker />
      </button>
      {ask && (
        <Menu
          anchor={ask}
          onClose={() => setAsk(null)}
          items={LANGUAGES.map(([code, label]) => ({ label, onClick: () => (setLanguage(deck, side, code), say(code)) }))}
        />
      )}
    </span>
  );
}

export function Side({ card, side, open }: { card: Pick<Card, "front" | "back" | "image" | "imageSide" | "cover" | "notebookId"> & { swapped?: boolean }; side: "front" | "back"; open?: boolean }) {
  return (
    <>
      {card.image && (card.imageSide ?? "front") === side && <Picture blob={card.image} cover={card.cover} open={open} />}
      {card[side] && (
        <p>
          <Rich text={card[side]} size={24} />
          {canSpeak() && !hasMath(card[side]) && <Speaker deck={card.notebookId} side={card.swapped ? (side === "front" ? "back" : "front") : side} text={card[side]} />}
        </p>
      )}
    </>
  );
}
