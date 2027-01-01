import { useEffect, useState } from "react";
import { SHARE_EVENT, shareFiles } from "./pdf/export";
import { Library } from "./library/Library";
import { Editor } from "./editor/Editor";
import { changeNotebook } from "./model/db";
import { refreshAccount } from "./tutor/account";
import { RecordingPill } from "./editor/Audio";
import { startSync } from "./sync/sync";
import { readInvitation, startPost } from "./model/friends";
import { ReceiveDialog, type Arrival } from "./ui/ReceiveDialog";
import { RoomNews } from "./ui/Together";
import { startRooms } from "./model/rooms";
import { startSpaces } from "./model/spaces";
import { startWeek } from "./model/feed";
import { startPresence } from "./model/presence";
import { Cheers, KnockToast, VoicePill } from "./ui/Spaces";
import { Nudges } from "./ui/Pact";
import { arrive, readFrom, startCounting } from "./model/partner";
import { ClockOverlay } from "./ui/Clock";
import { useTimerEngine } from "./model/timer";
import { SettingsDialog } from "./ui/SettingsDialog";
import { Questions } from "./ui/ask";
import { reportFailures } from "./ui/failed";
import { applyUpdate, dismissUpdate, startUpdates, useUpdate } from "./update";

function readHash(): string | null {
  const m = /^#\/nb\/(.+)$/.exec(location.hash);
  return m ? decodeURIComponent(m[1]) : null;
}

const LINK = "meganotes.link";
function keepLink(hash: string) {
  try {
    if (hash) sessionStorage.setItem(LINK, hash);
    else sessionStorage.removeItem(LINK);
  } catch {
    /* then it is lost if the app restarts now */
  }
}
/**
 * …#heft=CODE or …#freund=CODE&name=… Taken out of the address at once, so it doesn't stay in the
 * history. Kept until it has been dealt with: the app may restart itself right now (update, storage).
 */
function arrivedLink(): Arrival | null {
  const link = /^#(heft|freund|projekt)=/i;
  if (link.test(location.hash)) {
    const hash = location.hash;
    keepLink(hash);
    history.replaceState(null, "", location.pathname + location.search);
    return readInvitation(hash) ?? {};
  }
  try {
    const kept = sessionStorage.getItem(LINK) ?? "";
    return link.test(kept) ? readInvitation(kept) : null;
  } catch {
    return null;
  }
}

export function App() {
  const [openId, setOpenId] = useState<string | null>(readHash);
  const [settingsOpen, setSettingsOpen] = useState<boolean | "backup">(false);
  const [arrival, setArrival] = useState<Arrival | null>(null);

  useEffect(() => {
    const on = () => {
      const from = readFrom(location.hash);
      if (from) {
        history.replaceState(null, "", location.pathname + location.search);
        void arrive(from);
      }
      const a = arrivedLink();
      if (a) setArrival(a);
      setOpenId(readHash());
    };
    on();
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);

  const open = async (id: string, page?: number) => {
    if (page !== undefined) {
      await changeNotebook(id, { lastPage: page });
    }
    if (readHash()) history.replaceState(history.state, "", `#/nb/${encodeURIComponent(id)}`);
    else history.pushState({ fromLibrary: true }, "", `#/nb/${encodeURIComponent(id)}`);
    setOpenId(id);
  };
  /** another tab: replaces the history entry, so "back" still leads to the library */
  const switchTo = async (id: string, page?: number) => {
    if (page !== undefined) await changeNotebook(id, { lastPage: page }).catch(() => {});
    history.replaceState(history.state, "", `#/nb/${encodeURIComponent(id)}`);
    setOpenId(id);
  };
  // is the AI unlocked on this device? (search and live tutor need to know, too)
  useEffect(reportFailures, []);
  useEffect(() => {
    void refreshAccount();
    startSync();
    startRooms();
    startSpaces();
    startWeek();
    startPresence();
    startCounting();
    startUpdates();
    return startPost();
  }, []);
  useTimerEngine();
  const update = useUpdate();
  const [ready, setReady] = useState<File[] | null>(null);
  useEffect(() => {
    const on = (e: Event) => setReady((e as CustomEvent<File[]>).detail);
    window.addEventListener(SHARE_EVENT, on);
    return () => window.removeEventListener(SHARE_EVENT, on);
  }, []);
  const close = () => {
    if (history.state?.fromLibrary) return history.back();
    // opened by a link: there is no library to go back to yet
    history.replaceState(null, "", location.pathname + location.search);
    setOpenId(null);
  };

  return (
    <>
      {openId ? (
        <Editor key={openId} notebookId={openId} onClose={close} onSwitch={switchTo} onOpenSettings={() => setSettingsOpen(true)} onFriends={() => setArrival({ tab: "me" })} />
      ) : (
        <Library onOpen={open} onOpenSettings={(at) => setSettingsOpen(at ?? true)} onReceive={setArrival} />
      )}
      {arrival && (
        <ReceiveDialog
          key={arrival.room ?? arrival.code ?? arrival.friend?.address ?? "neu"}
          arrival={arrival}
          onClose={() => (keepLink(""), setArrival(null))}
          onOpen={(id, page) => {
            keepLink("");
            setArrival(null);
            void open(id, page);
          }}
        />
      )}
      <RecordingPill />
      <ClockOverlay />
      <Cheers />
      <KnockToast />
      <VoicePill />
      <Nudges />
      <RoomNews openId={openId} onOpen={(id) => void open(id)} />
      {ready && (
        <div className="toast action">
          {ready.length === 1 ? "Die Datei ist fertig" : `${ready.length} Dateien sind fertig`}
          <button onClick={() => (shareFiles(ready), setReady(null))}>Teilen</button>
          <button onClick={() => setReady(null)}>Verwerfen</button>
        </div>
      )}
      {update && !ready && (
        <div className="toast action update">
          Neue Version ist da
          <button onClick={() => void applyUpdate()}>Aktualisieren</button>
          <button onClick={dismissUpdate}>Später</button>
        </div>
      )}
      <Questions />
      {settingsOpen && <SettingsDialog at={settingsOpen === "backup" ? "backup" : undefined} onClose={() => setSettingsOpen(false)} />}
    </>
  );
}
