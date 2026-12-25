// Brings two versions of the same thing together. `base` is the version both devices
// last had in common: comparing with it shows who changed what. Without it (null),
// everything from both sides is kept.
import type { Page } from "../model/types";

export type Rec = { id: string } & Record<string, unknown>;

/** Deep comparison. Coordinates are stored with 32 bits, so they are compared that way. */
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === "number" && typeof b === "number") return Math.fround(a) === Math.fround(b);
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (a instanceof Blob || b instanceof Blob) return a instanceof Blob && b instanceof Blob && a.size === b.size;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!same(a[i], b[i])) return false;
    return true;
  }
  const x = a as Record<string, unknown>,
    y = b as Record<string, unknown>;
  for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) if (!same(x[k], y[k])) return false;
  return true;
}

/** Field by field; if both changed the same one, the newer side wins. */
function mergeFields(base: Rec | null, local: Rec, remote: Rec, preferLocal: boolean, skip: string[] = []): Rec {
  const out: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(remote), ...Object.keys(local)])) {
    if (skip.includes(k)) continue;
    const l = local[k],
      r = remote[k],
      b = base?.[k];
    const v = same(l, b) ? r : same(r, b) ? l : preferLocal ? l : r;
    if (v !== undefined) out[k] = v;
  }
  return out as Rec;
}

/** Strokes, text boxes, …: additions from both sides stay, a change beats a deletion. */
export function mergeList<T extends { id: string }>(base: T[], local: T[], remote: T[], preferLocal: boolean): T[] {
  const B = new Map(base.map((x) => [x.id, x])),
    L = new Map(local.map((x) => [x.id, x])),
    R = new Set(remote.map((x) => x.id));
  const out: T[] = [];
  for (const r of remote) {
    const b = B.get(r.id),
      l = L.get(r.id);
    if (!l) {
      if (!b || !same(r, b)) out.push(r);
    } else out.push(same(l, r) || same(l, b) ? r : same(r, b) || preferLocal ? l : r);
  }
  for (const l of local) if (!R.has(l.id) && !(B.has(l.id) && same(l, B.get(l.id)))) out.push(l);
  return out;
}

/** Order of the pages in a notebook. */
export function mergeOrder(base: string[], local: string[], remote: string[]): string[] {
  const B = new Set(base),
    L = new Set(local),
    R = new Set(remote);
  const keep = (id: string) => (L.has(id) && R.has(id)) || !B.has(id);
  const both = (list: string[]) => list.filter((id) => B.has(id) && L.has(id) && R.has(id)).join();
  const [first, second] = both(local) !== both(base) ? [local, remote] : [remote, local];
  const out = first.filter(keep);
  second.forEach((id, i) => {
    if (!keep(id) || out.includes(id)) return;
    // behind the page it follows on the other device
    let at = -1;
    for (let k = i - 1; k >= 0 && at < 0; k--) at = out.indexOf(second[k]);
    out.splice(at + 1, 0, id);
  });
  return out;
}

/** Something that was sent from here while the answer is missing. */
export interface Try {
  tag: string;
  base: Rec;
}
/** Every packet carries its own mark and those of the packets before it. */
export const MARKS = 40;
export const cleanTags = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length < 40).slice(-MARKS) : undefined);

/**
 * The version both sides last had in common. If the connection broke off while something was being
 * sent (or the app was closed), it may have arrived all the same. Then that is the common version:
 * otherwise what was deleted here meanwhile would return, and so would what others have deleted since.
 * `before`: marks of the version known here, `tags`: marks of the one that came.
 */
export function common(base: Rec | null, before: string[] | undefined, tries: Try[], tags: string[] | undefined, theirs: Rec): Rec | null {
  const arrived = tries.filter((x) => tags?.includes(x.tag)).at(-1);
  if (arrived) return arrived.base;
  if (before?.length && tags?.includes(before.at(-1)!)) return base; // complete, so it didn't arrive
  return agreed(base, tries.at(-1)?.base, theirs);
}

/** The same without marks (made by an older version of the app): judged by what is in it. */
export function agreed(base: Rec | null, sent: Rec | null | undefined, theirs: Rec): Rec | null {
  if (!sent) return base;
  const out: Record<string, unknown> = { ...base, id: theirs.id };
  for (const k of new Set([...Object.keys(theirs), ...Object.keys(sent)])) {
    const list = (x: Rec | null) => (Array.isArray(x?.[k]) ? (x[k] as unknown[]) : []);
    if (same(sent[k], theirs[k])) out[k] = theirs[k];
    else if (k === "pageIds") {
      const [b, s, t] = [base, sent, theirs].map((x) => new Set(list(x)));
      const known = new Set([...t].filter((x) => b.has(x) || s.has(x)).concat([...b].filter((x) => !t.has(x) && s.has(x))));
      const order = (x: Set<unknown>, y: Set<unknown>) => [...x].filter((v) => y.has(v)).join();
      const first = order(s, t) === order(t, s) ? s : b;
      out[k] = [...new Set([...[...first].filter((x) => known.has(x)), ...known])];
    } else if (["strokes", "items", "marks"].includes(k)) {
      const [b, s, t] = [base, sent, theirs].map((x) => new Map((list(x) as Rec[]).map((v) => [v.id, v])));
      out[k] = [
        ...[...t.values()].flatMap((x) => (same(s.get(x.id), x) ? [x] : b.has(x.id) ? [b.get(x.id)!] : [])),
        ...[...b.values()].filter((x) => !t.has(x.id) && s.has(x.id)), // taken away by the others, not by us
      ];
    }
  }
  return out as Rec;
}

const n = (v: unknown) => (typeof v === "number" ? v : 0);

/** Pages have to be unpacked. */
export function merge(store: string, base: Rec | null, local: Rec, remote: Rec): Rec {
  if (same(local, remote) || same(local, base)) return remote;
  if (same(remote, base)) return local;
  if (store === "pages") {
    const [b, l, r] = [base, local, remote] as unknown as [Page | null, Page, Page];
    const newer = l.updatedAt >= r.updatedAt;
    const out = mergeFields(base, local, remote, newer, ["strokes", "items", "marks", "updatedAt"]) as unknown as Page;
    out.strokes = mergeList(b?.strokes ?? [], l.strokes, r.strokes, newer);
    out.items = mergeList(b?.items ?? [], l.items ?? [], r.items ?? [], newer);
    out.marks = mergeList(b?.marks ?? [], l.marks ?? [], r.marks ?? [], newer);
    out.updatedAt = Math.max(l.updatedAt, r.updatedAt) + 1; // neither side has seen this version
    return out as unknown as Rec;
  }
  if (store === "notebooks") {
    const out = mergeFields(base, local, remote, n(local.updatedAt) >= n(remote.updatedAt), ["pageIds", "updatedAt"]);
    out.pageIds = mergeOrder((base?.pageIds as string[]) ?? [], local.pageIds as string[], remote.pageIds as string[]);
    out.updatedAt = Math.max(n(local.updatedAt), n(remote.updatedAt));
    return out;
  }
  // one own device has it from a friend, the other heard that it was taken back: the later news counts
  if (store === "people" && local.kind !== remote.kind && (local.kind === "gone" || remote.kind === "gone")) {
    const [gone, other] = local.kind === "gone" ? [local, remote] : [remote, local];
    return other.kind === "post" || n(gone.at) >= n(other.at) ? gone : other;
  }
  return mergeFields(base, local, remote, store === "cards" ? n(local.reps) >= n(remote.reps) : true);
}
