// Links on a page: to another page, to a notebook or to a web address.
// Stored with a text box as "seite:ID", "heft:ID" or the address itself.
import type { Page, PageItem, TextItem } from "./types";

export type Target = { page: string } | { notebook: string } | { url: string };

const ID = /^[\w-]{1,100}$/;

/** Only ordinary web and mail addresses, never anything that could run in the app. */
export function webAddress(text: string): string | null {
  const t = text.trim();
  if (!t || /\s/.test(t) || t.length > 2000) return null;
  const full = /^(https?:\/\/|mailto:)/i.test(t) ? t : /^[^@/]+@[^@/]+\.\w{2,}$/.test(t) ? `mailto:${t}` : /^[\w-]+(\.[\w-]+)*\.[a-z]{2,}([/?#:].*)?$/i.test(t) ? `https://${t}` : null;
  try {
    const u = full && new URL(full);
    return u && /^(https?|mailto):$/.test(u.protocol) ? u.href : null;
  } catch {
    return null;
  }
}

export function readTarget(link: unknown): Target | null {
  if (typeof link !== "string") return null;
  const [, kind, id] = /^(seite|heft):(.*)$/.exec(link) ?? [];
  if (kind) return ID.test(id) ? (kind === "seite" ? { page: id } : { notebook: id }) : null;
  const url = /^(https?|mailto):/i.test(link) ? webAddress(link) : null;
  return url ? { url } : null;
}

/** Where a text box leads: its own link, or the first address written in it. */
export function targetOf(t: TextItem): Target | null {
  if (t.link) return readTarget(t.link);
  const written = /(?:https?:\/\/|www\.)[^\s<>"„“]+/i.exec(t.text)?.[0].replace(/[.,;:!?)\]]+$/, "");
  const url = written && webAddress(written);
  return url ? { url } : null;
}

/** After pages got new ids: links among them stay among them. */
export function relink<T extends Pick<Page, "items">>(pages: T[], ids: Map<string, string>): T[] {
  const change = (i: PageItem): PageItem => {
    if (i.type !== "text" || !i.link) return i;
    const to = readTarget(i.link);
    const now = to && "page" in to && ids.get(to.page);
    return now ? { ...i, link: `seite:${now}` } : i;
  };
  return pages.map((p) => (p.items?.some((i) => i.type === "text" && i.link) ? { ...p, items: p.items.map(change) } : p));
}
