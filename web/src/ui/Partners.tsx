import { useEffect, useState } from "react";
import { listNotebooks } from "../model/db";
import { deletePartner, getAbout, layOut, listPartners, NotOwner, partnerLink, saveAbout, savePartner, type Partner } from "../model/partner";
import { privacyDraft, imprintDraft } from "../model/legal";
import type { Notebook } from "../model/types";
import { errorOf, sure, tell } from "./ask";
import { Avatar } from "./Friends";
import { Icon } from "./icons";
import { Dialog } from "./Menu";
import { Qr } from "./Qr";

const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[äöüß]/g, (c) => ({ ä: "ae", ö: "oe", ü: "ue", ß: "ss" })[c]!)
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 30);

/** For whoever runs Meganotes: a link for everybody who recommends it, and what came of it. */
export function PartnersDialog({ onClose }: { onClose: () => void }) {
  const [list, setList] = useState<Partner[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [edit, setEdit] = useState<Partner | "new" | null>(null);
  const load = () =>
    listPartners().then(setList, (e) => setError(e instanceof NotOwner ? "Verwaltet wird das auf einem anderen Gerät. Schalte dort den Geräte-Abgleich ein und verbinde dieses hier." : errorOf(e)));
  useEffect(() => void load(), []);
  if (edit) return <Edit partner={edit === "new" ? null : edit} taken={(list ?? []).map((p) => p.id)} onClose={() => (setEdit(null), void load())} />;
  return (
    <Dialog
      wide
      title="Empfehlungen"
      onClose={onClose}
      cancel={false}
      footer={
        <button className="link strong" onClick={onClose}>
          Fertig
        </button>
      }
    >
      {error && (
        <p className="hint error" role="alert">
          {error}
        </p>
      )}
      {list && (
        <>
          {list.length > 0 && (
            <ul className="partners">
              {list.map((p) => (
                <li key={p.id} className={p.off ? "off" : ""}>
                  <button onClick={() => setEdit(p)} aria-label={`${p.name} bearbeiten`}>
                    <Avatar name={p.name} address={p.id} />
                    <span>
                      <b>{p.name}</b>
                      <small>{p.off ? "Pausiert" : `#von=${p.id}`}</small>
                    </span>
                    <Numbers p={p} />
                    <Icon.chevronRight />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <button className="btn primary wide" onClick={() => setEdit("new")}>
            <Icon.plus /> Neuer Link
          </button>
        </>
      )}
    </Dialog>
  );
}

function Numbers({ p }: { p: Partner }) {
  const { visit = 0, start = 0, stay = 0 } = p.sums;
  return (
    <span className="numbers">
      {(
        [
          [visit, "gekommen"],
          [start, "angefangen"],
          [stay, "geblieben"],
        ] as const
      ).map(([n, t]) => (
        <span key={t}>
          <b>{n}</b>
          <small>{t}</small>
        </span>
      ))}
    </span>
  );
}

function Edit({ partner: p, taken, onClose }: { partner: Partner | null; taken: string[]; onClose: () => void }) {
  const [name, setName] = useState(p?.name ?? "");
  const [title, setTitle] = useState(p?.title ?? "");
  const [heft, setHeft] = useState(p?.heft ?? "");
  const [book, setBook] = useState("");
  const [books, setBooks] = useState<Notebook[]>([]);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => void listNotebooks().then((l) => setBooks(l.filter((n) => !n.trashedAt))), []);
  let id = p?.id ?? (slug(name) || "");
  if (!p) for (let i = 2; taken.includes(id); i++) id = `${slug(name).slice(0, 27)}-${i}`;
  const link = id && partnerLink(id);
  const run = async (work: () => Promise<unknown>, close = true) => {
    setBusy(true);
    await work().then(() => close && onClose(), (e) => tell("Das hat nicht geklappt", errorOf(e)));
    setBusy(false);
  };
  const save = (off = p?.off ?? false) =>
    run(async () => {
      const code = book ? await layOut(book) : heft;
      await savePartner({ id, name: name.trim(), title: title.trim(), heft: code, off });
      setHeft(code);
    });
  return (
    <Dialog
      title={p ? p.name : "Neuer Link"}
      onClose={onClose}
      footer={
        <button className="btn primary" disabled={busy || id.length < 2 || !name.trim()} onClick={() => void save()}>
          Sichern
        </button>
      }
    >
      <div className="partner-form">
        {p && <Numbers p={p} />}
        <label className="field-label" htmlFor="p-name">
          Name
        </label>
        <input id="p-name" className="text-input" maxLength={40} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
        <label className="field-label" htmlFor="p-book">
          Lernset
        </label>
        <select
          id="p-book"
          className="text-input"
          value={book || (heft ? "keep" : "")}
          onChange={(e) => {
            const v = e.target.value;
            setBook(v === "keep" ? "" : v);
            if (!v) setHeft("");
            const n = books.find((x) => x.id === v);
            if (n && !title) setTitle(n.title);
          }}
        >
          <option value="">Keins</option>
          {heft && <option value="keep">{title || "Wie bisher"}</option>}
          {books.map((n) => (
            <option key={n.id} value={n.id}>
              {n.title}
            </option>
          ))}
        </select>
        {(heft || book) && <input className="text-input" aria-label="Name des Lernsets" placeholder="Name des Lernsets" maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} />}
        {p && (
          <>
            <Qr value={link} label={`QR-Code von ${p.name}`} />
            <div className="row">
              <output className="mono partner-link">{link.replace(/^https?:\/\//, "")}</output>
              <button className="btn" onClick={() => void navigator.clipboard.writeText(link).then(() => setCopied(true), () => {})}>
                {copied ? <Icon.check /> : <Icon.copy />} Kopieren
              </button>
            </div>
            <div className="row space-foot">
              <button className="btn" disabled={busy} onClick={() => void save(!p.off)}>
                {p.off ? "Wieder einschalten" : "Pausieren"}
              </button>
              <button className="link danger" disabled={busy} onClick={async () => (await sure(`„${p.name}“ löschen?`, "Löschen", "Der Link führt dann ins Leere, und die Zahlen sind weg.")) && void run(() => deletePartner(p.id))}>
                Löschen
              </button>
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}

/** Who runs this and what happens with the data. */
export function AboutDialog({ onClose }: { onClose: () => void }) {
  const [about, setAbout] = useState<{ imprint: string; privacy: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => void getAbout().then(setAbout), []);
  const save = async () => {
    // a placeholder that is still in the text would be published as it is
    const open = /\[[^\]]{2,40}\]/.exec(`${about!.imprint}\n${about!.privacy}`)?.[0];
    if (open) return void tell("Da fehlt noch etwas", `${open} muss noch ausgefüllt werden.`);
    setBusy(true);
    await saveAbout(about!).then(onClose, (e) => tell("Das hat nicht geklappt", errorOf(e)));
    setBusy(false);
  };
  return (
    <Dialog
      wide
      title="Impressum und Datenschutz"
      onClose={onClose}
      footer={
        <button className="btn primary" disabled={!about || busy} onClick={() => void save()}>
          Veröffentlichen
        </button>
      }
    >
      {about && (
        <div className="about-form">
          {(
            [
              ["imprint", "Impressum", imprintDraft],
              ["privacy", "Datenschutz", privacyDraft],
            ] as const
          ).map(([k, label, draft]) => (
            <div key={k}>
              <div className="row">
                <label className="field-label" htmlFor={`a-${k}`}>
                  {label}
                </label>
                <span className="spacer" />
                {!about[k] && (
                  <button className="link small" onClick={() => setAbout({ ...about, [k]: draft })}>
                    Entwurf einsetzen
                  </button>
                )}
              </div>
              <textarea id={`a-${k}`} className="text-input" rows={k === "imprint" ? 7 : 14} maxLength={30_000} value={about[k]} onChange={(e) => setAbout({ ...about, [k]: e.target.value })} />
            </div>
          ))}
        </div>
      )}
    </Dialog>
  );
}
