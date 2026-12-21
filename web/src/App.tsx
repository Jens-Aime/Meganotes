import { useEffect, useState } from "react";
import { Library } from "./library/Library";
import { Editor } from "./editor/Editor";
import { getNotebook, saveNotebook } from "./model/db";
import { SettingsDialog } from "./ui/SettingsDialog";

function readHash(): string | null {
  const m = /^#\/nb\/(.+)$/.exec(location.hash);
  return m ? decodeURIComponent(m[1]) : null;
}

export function App() {
  const [openId, setOpenId] = useState<string | null>(readHash);
  const [settingsOpen, setSettingsOpen] = useState(false);

  useEffect(() => {
    const on = () => setOpenId(readHash());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);

  const open = async (id: string, page?: number) => {
    if (page !== undefined) {
      const nb = await getNotebook(id);
      if (nb) await saveNotebook({ ...nb, lastPage: page });
    }
    location.hash = `#/nb/${encodeURIComponent(id)}`;
  };
  const close = () => {
    if (history.length > 1 && readHash()) history.back();
    else location.hash = "";
    setTimeout(() => setOpenId(readHash()), 0);
  };

  return (
    <>
      {openId ? (
        <Editor key={openId} notebookId={openId} onClose={close} onOpenSettings={() => setSettingsOpen(true)} />
      ) : (
        <Library onOpen={open} onOpenSettings={() => setSettingsOpen(true)} />
      )}
      {settingsOpen && <SettingsDialog onClose={() => setSettingsOpen(false)} />}
    </>
  );
}
