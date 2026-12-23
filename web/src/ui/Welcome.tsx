import { useEffect, useState, type ReactNode } from "react";
import { example } from "../learn/example";
import { SCENES } from "../learn/pages";
import { keepMade } from "../model/gather";
import { getAbout, greeted, insideOtherApp, useFrom } from "../model/partner";
import { errorOf, tell } from "./ask";
import { Avatar } from "./Friends";
import { Icon } from "./icons";
import { Dialog } from "./Menu";
import { SceneView } from "./Methods";
import { syllables } from "./syllables";

/** Three things that make the difference, as pictures. */
function Glimpses() {
  return (
    <ul className="glimpses">
      <li>
        <span className="glimpse">
          <i>⚡</i>
          <b>=</b>
          <i>🌊</i>
        </span>
        <b>Merkbilder</b>
      </li>
      <li>
        <span className="glimpse scene-glimpse">
          <SceneView scene={SCENES[0]} count={0} width={220} />
        </span>
        <b>{syllables("Gedächtnispalast")}</b>
      </li>
      <li>
        <span className="glimpse">
          <span className="pact-days" aria-hidden="true">
            <i className="kept">
              <Icon.check />
            </i>
            <i className="kept">
              <Icon.check />
            </i>
            <i className="kept">
              <Icon.check />
            </i>
            <i className="open now" style={{ "--share": 0.6 } as React.CSSProperties}>
              D
            </i>
          </span>
        </span>
        <b>Lernpakt</b>
      </li>
    </ul>
  );
}

/** Instagram and TikTok show links in a browser of their own, where nothing can be installed. */
export function OtherApp() {
  const [app] = useState(insideOtherApp);
  const from = useFrom();
  const [copied, setCopied] = useState(false);
  if (!app) return null;
  const link = `${location.origin}${location.pathname}${from ? `#von=${from.id}` : ""}`;
  return (
    <div className="other-app" role="note">
      <span>
        Tippe auf <b>⋯</b> und dann auf <b>Im Browser öffnen</b>.
      </span>
      <button className="btn" onClick={() => void navigator.clipboard.writeText(link).then(() => setCopied(true), () => {})}>
        {copied ? <Icon.check /> : <Icon.copy />} Link kopieren
      </button>
    </div>
  );
}

/** Opens a notebook that shows what Meganotes is about. */
export function useExample(onOpen: (id: string) => void) {
  const [busy, setBusy] = useState(false);
  const show = async () => {
    if (busy) return;
    setBusy(true);
    await example()
      .then((made) => keepMade(made, null))
      .then(onOpen, (e) => tell("Das hat nicht geklappt", errorOf(e)));
    setBusy(false);
  };
  return { busy, show };
}

/** The first thing somebody sees: what it is, and one tap to try it. `children`: the other ways to begin. */
export function Welcome({ onOpen, onTake, children }: { onOpen: (id: string) => void; onTake: (code: string) => void; children: ReactNode }) {
  const from = useFrom();
  const { busy, show } = useExample(onOpen);
  return (
    <div className="empty welcome">
      <OtherApp />
      {from ? (
        <p className="recommended">
          <Avatar name={from.name} address={from.id} />
          <span>
            Empfohlen von <b>{from.name}</b>
          </span>
        </p>
      ) : (
        <div className="empty-art" />
      )}
      <h2>Schreiben. Merken. Dranbleiben.</h2>
      <Glimpses />
      <div className="row">
        {from?.heft && (
          <button className="btn primary big" onClick={() => (greeted(), onTake(from.heft))}>
            <Icon.inbox /> {from.title || `Lernset von ${from.name}`}
          </button>
        )}
        <button className={"btn big" + (from?.heft ? "" : " primary")} disabled={busy} onClick={() => (greeted(), void show())}>
          <Icon.play /> Beispiel ansehen
        </button>
      </div>
      <div className="row more-ways">{children}</div>
      <Legal />
    </div>
  );
}

/** Somebody who already uses Meganotes came by a recommendation. */
export function Greeting({ onTake }: { onTake: (code: string) => void }) {
  const from = useFrom();
  if (!from || from.met || !from.heft) return null;
  return (
    <Dialog title={from.name} onClose={greeted}>
      <div className="meet">
        <Avatar name={from.name} address={from.id} />
        <b>{from.title || "Lernset"}</b>
        <button className="btn primary wide" onClick={() => (greeted(), onTake(from.heft))}>
          <Icon.inbox /> Ansehen
        </button>
      </div>
    </Dialog>
  );
}

/** Who runs this and what happens with the data; only shown once it has been filled in. */
export function Legal() {
  const [about, setAbout] = useState<{ imprint: string; privacy: string } | null>(null);
  const [open, setOpen] = useState<"imprint" | "privacy" | null>(null);
  useEffect(() => {
    let on = true;
    void getAbout().then((a) => on && setAbout(a), () => {});
    return () => void (on = false);
  }, []);
  if (!about?.imprint && !about?.privacy) return null;
  return (
    <p className="legal">
      {about.imprint && (
        <button className="link small" onClick={() => setOpen("imprint")}>
          Impressum
        </button>
      )}
      {about.privacy && (
        <button className="link small" onClick={() => setOpen("privacy")}>
          Datenschutz
        </button>
      )}
      {open && (
        <Dialog
          title={open === "imprint" ? "Impressum" : "Datenschutz"}
          onClose={() => setOpen(null)}
          cancel={false}
          footer={
            <button className="link strong" onClick={() => setOpen(null)}>
              Fertig
            </button>
          }
        >
          <div className="legal-text">{about[open]}</div>
        </Dialog>
      )}
    </p>
  );
}
