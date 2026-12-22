// What friends show each other: a notebook to look through and to take along. It goes to all
// friends one has at that moment, encrypted like every other notebook, and is gone after 30
// days. There is no public feed; see PLANUNG.md for what that would need.
import { pack, unpack } from "../sync/codec";
import { renderPageImage } from "../ink/pageRender";
import { getNotebook, getPages } from "./db";
import { change, dropNote, type Friend, type Post } from "./friends";
import { uid } from "./ids";
import { deleteLink, fetchLeft, leave, sendLink } from "./links";
import { flushAll } from "./saver";
import type { Page } from "./types";

const PREVIEW = "preview";
/** pictures of the first pages; the notebook itself comes when somebody takes it */
const SHOWN = 10;
const MAX = 12 * 1024 * 1024;

const written = (p: Page) => !!(p.strokes.length || p.items?.length || p.pdf);

async function pictures(pages: Page[]): Promise<Blob[]> {
  const out: Blob[] = [];
  for (const p of pages.filter(written).slice(0, SHOWN)) {
    const c = await renderPageImage(p, 1300);
    out.push(await new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("Das Heft lässt sich nicht zeigen."))), "image/jpeg", 0.75)));
    c.width = c.height = 0;
  }
  return out;
}

/** Shows a notebook to all friends. What was shown of it before is replaced. */
export async function publish(notebookId: string, friends: Friend[], before: Post[]) {
  await flushAll();
  const nb = await getNotebook(notebookId);
  if (!nb) throw new Error("Das Heft gibt es nicht mehr.");
  const images = await pictures(await getPages(nb));
  if (!images.length) throw new Error("In diesem Heft steht noch nichts.");
  const preview = await leave(PREVIEW, await pack({ images }));
  const link = await sendLink(notebookId);
  const key = uid();
  const post: Post = {
    id: `post:${key}`,
    kind: "post",
    from: null,
    name: "",
    title: nb.title,
    pages: nb.pageIds.length,
    code: link.code,
    preview: preview.code,
    at: Date.now(),
    until: Math.min(link.until, preview.until),
    notebookId,
    secrets: [link, preview].map(({ code, secret }) => ({ code, secret })),
  };
  const { title, pages, code, at, until } = post;
  const told = await Promise.allSettled(friends.map((f) => dropNote(f.address, { kind: "post", id: key, title: title.slice(0, 200), pages, code, preview: preview.code, at, until })));
  if (friends.length && told.every((t) => t.status === "rejected")) {
    await Promise.allSettled(post.secrets!.map(deleteLink));
    throw (told[0] as PromiseRejectedResult).reason;
  }
  await change([post]);
  for (const old of before) if (old.from === null && old.notebookId === notebookId) await takeBack(old, friends);
}

/** Nobody can look at it or take it any more; whoever has taken it keeps it. */
export async function takeBack(p: Post, friends: Friend[]) {
  await Promise.all((p.secrets ?? []).map(deleteLink));
  await change([], [p.id]);
  await Promise.allSettled(friends.map((f) => dropNote(f.address, { kind: "unpost", id: p.id.slice(5) })));
}

export async function like(p: Post) {
  if (!p.from || p.liked) return;
  await change([{ ...p, liked: true }]);
  await dropNote(p.from, { kind: "heart", id: p.id.split(":")[2] }).catch(async (e) => {
    await change([{ ...p, liked: false }]);
    throw e;
  });
}

const seen = new Map<string, Promise<string[] | null>>();
/** Addresses of the pictures; null if they were taken back. */
export function look(p: Post): Promise<string[] | null> {
  let got = seen.get(p.preview);
  if (!got) {
    got = fetchLeft(PREVIEW, p.preview, MAX).then((b) => {
      if (!b) return null;
      const { images } = unpack(b) as { images?: unknown };
      // from somebody else: nothing but pictures
      return (Array.isArray(images) ? images : []).filter((x): x is Blob => x instanceof Blob).slice(0, SHOWN).map((x) => URL.createObjectURL(new Blob([x], { type: "image/jpeg" })));
    });
    seen.set(p.preview, got);
    got.catch(() => seen.delete(p.preview));
  }
  return got;
}

const LAST = "meganotes.feed.seen.v1";
export const lastLook = () => {
  try {
    return Number(localStorage.getItem(LAST)) || 0;
  } catch {
    return 0;
  }
};
export const looked = () => {
  try {
    localStorage.setItem(LAST, String(Date.now()));
  } catch {
    /* the dot comes back */
  }
};
