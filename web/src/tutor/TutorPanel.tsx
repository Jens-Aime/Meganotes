import { useEffect, useRef, useState } from "react";
import type { Page, TutorMark } from "../model/types";
import { useSettings, MODELS } from "../model/settings";
import { uid } from "../model/ids";
import type { ChatTurn, PageContext } from "./claude";
import { refreshAccount, useAccount } from "./account";
import { SignIn } from "./SignIn";
import { chat, checkPage, errorText, hasKey, modelLabel } from "./ai";
import type { TutorHost } from "./tools";
import { Icon } from "../ui/icons";

interface Msg {
  id: string;
  role: "user" | "assistant";
  text: string;
  marks?: { id: string; kind: TutorMark["kind"]; text: string; n: number }[];
  image?: string;
  actions?: string[];
  live?: boolean;
  error?: boolean;
  pending?: boolean;
}

export interface TutorRequest {
  id: string;
  question: string;
  scope: "page" | "selection";
}

const conversations = new Map<string, Msg[]>();
const convListeners = new Set<(notebookId: string) => void>();

/** Add a tutor message from outside the panel (e.g. the live tutor). */
export function pushTutorMessage(
  notebookId: string,
  m: { text: string; marks?: { id: string; kind: TutorMark["kind"]; text: string }[] },
) {
  const list = conversations.get(notebookId) ?? [];
  conversations.set(notebookId, [
    ...list,
    {
      id: uid(),
      role: "assistant",
      text: m.text,
      marks: m.marks?.map((k, i) => ({ ...k, n: i + 1 })),
      live: true,
    },
  ]);
  convListeners.forEach((l) => l(notebookId));
}

export function TutorPanel({
  notebookId,
  getContext,
  onMarks,
  onClearMarks,
  focusMarkId,
  request,
  onClose,
  onOpenSettings,
  host,
  children,
  live,
}: {
  notebookId: string;
  getContext: (scope: "page" | "selection") => Promise<{ ctx: PageContext; page: Page; preview: string } | null>;
  onMarks: (page: Page, marks: TutorMark[]) => void;
  onClearMarks: () => void;
  focusMarkId: string | null;
  request: TutorRequest | null;
  onClose: () => void;
  onOpenSettings: () => void;
  host?: TutorHost;
  children?: React.ReactNode;
  live?: { on: boolean; checking: boolean; toggle: () => void };
}) {
  const s = useSettings();
  const [msgs, setMsgs] = useState<Msg[]>(() => conversations.get(notebookId) ?? []);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const handled = useRef<string | null>(null);

  useEffect(() => {
    conversations.set(notebookId, msgs);
  }, [msgs, notebookId]);

  useEffect(() => {
    const l = (id: string) => id === notebookId && setMsgs(conversations.get(id) ?? []);
    convListeners.add(l);
    return () => {
      convListeners.delete(l);
    };
  }, [notebookId]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [msgs]);

  useEffect(() => {
    if (!focusMarkId) return;
    document.getElementById("mark-" + focusMarkId)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [focusMarkId]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const history = (): ChatTurn[] =>
    msgs
      .filter((m) => !m.error && !m.pending && m.text)
      .map((m) => ({
        role: m.role,
        text: m.marks?.length ? `${m.text}\n${m.marks.map((k) => `${k.n}. ${k.text}`).join("\n")}` : m.text,
      }))
      .slice(-16);

  const run = async (fn: (signal: AbortSignal) => Promise<void>) => {
    const ac = new AbortController();
    abortRef.current = ac;
    setBusy(true);
    try {
      await fn(ac.signal);
    } finally {
      setBusy(false);
      abortRef.current = null;
    }
  };

  const check = () =>
    run(async (signal) => {
      const got = await getContext("page");
      if (!got) return;
      const reply: Msg = { id: uid(), role: "assistant", text: "", pending: true };
      setMsgs((m) => [...m, { id: uid(), role: "user", text: "Prüf bitte meine Seite.", image: got.preview }, reply]);
      try {
        const res = await checkPage(s, got.ctx, signal);
        const marks: TutorMark[] = res.items.map((it) => ({ id: uid(), kind: it.kind, text: it.text, ...it.region }));
        onMarks(got.page, marks);
        setMsgs((m) =>
          m.map((x) =>
            x.id === reply.id
              ? {
                  ...x,
                  pending: false,
                  text: res.summary,
                  marks: marks.map((k, i) => ({ id: k.id, kind: k.kind, text: k.text, n: i + 1 })),
                }
              : x,
          ),
        );
      } catch (e) {
        if (signal.aborted) return setMsgs((m) => m.filter((x) => x.id !== reply.id));
        setMsgs((m) => m.map((x) => (x.id === reply.id ? { ...x, pending: false, error: true, text: errorText(e, s) } : x)));
      }
    });

  const ask = (question: string, scope: "page" | "selection" = "page") =>
    run(async (signal) => {
      const q = question.trim();
      if (!q) return;
      const prior = history();
      const got = await getContext(scope);
      const reply: Msg = { id: uid(), role: "assistant", text: "", pending: true };
      setMsgs((m) => [...m, { id: uid(), role: "user", text: q, image: scope === "selection" ? got?.preview : undefined }, reply]);
      setInput("");
      try {
        await chat(s, {
          history: prior,
          question: q,
          page: got?.ctx,
          signal,
          onText: (d) => setMsgs((m) => m.map((x) => (x.id === reply.id ? { ...x, text: x.text + d } : x))),
          host,
          onAction: (label) =>
            setMsgs((m) => m.map((x) => (x.id === reply.id ? { ...x, actions: [...(x.actions ?? []), label] } : x))),
        });
        setMsgs((m) => m.map((x) => (x.id === reply.id ? { ...x, pending: false } : x)));
      } catch (e) {
        if (signal.aborted) return setMsgs((m) => m.map((x) => (x.id === reply.id ? { ...x, pending: false } : x)));
        setMsgs((m) => m.map((x) => (x.id === reply.id ? { ...x, pending: false, error: true, text: errorText(e, s) } : x)));
      }
    });

  const account = useAccount();
  useEffect(() => void refreshAccount(), []);
  useEffect(() => {
    if (!request || handled.current === request.id || !hasKey(s)) return;
    handled.current = request.id;
    void ask(request.question, request.scope);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request, s.apiKey, s.openrouterKey, s.provider, account.signedIn]);

  const modelName = modelLabel(s, MODELS.find((m) => m.id === s.model)?.name ?? s.model);

  return (
    <aside className="tutor">
      <div className="tutor-head">
        <div className="tutor-title">
          <span className="tutor-badge">
            <Icon.tutor />
          </span>
          <div>
            <div className="tutor-name">Tutor</div>
            <button className="tutor-model" onClick={onOpenSettings}>
              {modelName}
            </button>
          </div>
        </div>
        <button className="icon-btn" onClick={onClose} aria-label="Tutor schließen">
          <Icon.close />
        </button>
      </div>

      {!hasKey(s) ? (
        <div className="tutor-setup">
          <h3>Tutor freischalten</h3>
          {s.provider === "builtin" && account.available ? (
            <>
              <p>Gib einmal deinen Zugangscode ein. Danach ist der Tutor auf diesem Gerät immer bereit.</p>
              <SignIn />
            </>
          ) : (
            <>
              <p>
                {s.provider === "builtin"
                  ? "Die eingebaute KI ist auf dem Server noch nicht eingerichtet. Bis dahin kannst du in den Einstellungen einen eigenen Schlüssel eintragen."
                  : "Für den gewählten Anbieter fehlt noch dein Schlüssel."}
              </p>
              <button className="btn primary" onClick={onOpenSettings}>
                Einstellungen öffnen
              </button>
            </>
          )}
        </div>
      ) : (
        <>
          {live && (
            <label className={"live-row" + (live.on ? " on" : "")}>
              <span className="live-row-text">
                <b>
                  Live mitlesen {live.on && <span className={"live-dot" + (live.checking ? " checking" : "")} />}
                </b>
                <small>Schaut nach jeder Schreibpause drüber und meldet sich nur bei Fehlern (roter Punkt am Rand).</small>
              </span>
              <input type="checkbox" className="switch" checked={live.on} onChange={live.toggle} />
            </label>
          )}
          <div className="tutor-actions">
            <button className="btn primary" disabled={busy} onClick={() => void check()}>
              <Icon.check /> Seite prüfen
            </button>
            <button
              className="btn"
              disabled={busy}
              onClick={() => void ask("Gib mir einen kleinen Hinweis, wie ich hier weiterkomme.")}
            >
              Hinweis
            </button>
            <button className="btn" disabled={busy} onClick={() => void ask("Erklär mir das Thema dieser Seite verständlich.")}>
              Erklären
            </button>
            {s.provider !== "openrouter" && (
              <button className="btn" disabled={busy} onClick={() => void ask("Mach mir Karteikarten zu dem Wichtigsten auf dieser Seite.")}>
                Karten
              </button>
            )}
          </div>

          {children}
          <div className="tutor-msgs" ref={listRef}>
            {msgs.length === 0 && (
              <div className="tutor-empty">
                <p>Schreib deine Aufgabe oder Mitschrift auf die Seite und tippe auf „Seite prüfen“.</p>
                <p>Oder umkreise eine Stelle mit dem Lasso und frag gezielt nach.</p>
                {s.provider !== "openrouter" && (
                  <p>
                    Der Tutor kann auch im Notizbuch arbeiten, z. B. „Schreib mir drei Übungsaufgaben auf eine neue Seite“ oder
                    „Schau dir Seite 1 an und erklär mir den Unterschied“.
                  </p>
                )}
              </div>
            )}
            {msgs.map((m) => (
              <div key={m.id} className={`msg ${m.role}${m.error ? " error" : ""}${m.live ? " live" : ""}`}>
                {m.live && <div className="live-label">Live-Tutor</div>}
                {m.image && <img className="msg-img" src={m.image} alt="Ausschnitt" />}
                {m.actions && m.actions.length > 0 && (
                  <div className="msg-actions">
                    {m.actions.map((a, i) => (
                      <span key={i} className={"action-chip" + (a.startsWith("Fehler") ? " bad" : "")}>
                        {a}
                      </span>
                    ))}
                  </div>
                )}
                {m.pending && !m.text ? (
                  <div className="typing">
                    <span />
                    <span />
                    <span />
                  </div>
                ) : (
                  <div className="msg-text">{m.text}</div>
                )}
                {m.marks && m.marks.length > 0 && (
                  <ol className="mark-list">
                    {m.marks.map((k) => (
                      <li
                        key={k.id}
                        id={"mark-" + k.id}
                        className={`mark-item ${k.kind}${focusMarkId === k.id ? " focus" : ""}`}
                      >
                        <span className="mark-n">{k.n}</span>
                        <span>{k.text}</span>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            ))}
          </div>

          <div className="tutor-foot">
            {msgs.some((m) => m.marks?.length) && (
              <button className="link small" onClick={onClearMarks}>
                Markierungen auf der Seite entfernen
              </button>
            )}
            <form
              className="tutor-input"
              onSubmit={(e) => {
                e.preventDefault();
                if (!busy) void ask(input);
              }}
            >
              <textarea
                rows={1}
                placeholder="Frag den Tutor …"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    if (!busy) void ask(input);
                  }
                }}
              />
              {busy ? (
                <button type="button" className="send stop" onClick={() => abortRef.current?.abort()} aria-label="Stopp">
                  <span className="stop-square" />
                </button>
              ) : (
                <button type="submit" className="send" disabled={!input.trim()} aria-label="Senden">
                  <Icon.send />
                </button>
              )}
            </form>
          </div>
        </>
      )}
    </aside>
  );
}
