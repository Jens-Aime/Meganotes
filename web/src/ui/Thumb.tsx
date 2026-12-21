import { useEffect, useRef, useState } from "react";
import type { Page } from "../model/types";
import { db } from "../model/db";
import { renderPageImage } from "../ink/pageRender";

const cache = new Map<string, string>();
const MAX_CACHE = 300;
let queue: Promise<unknown> = Promise.resolve();

function remember(key: string, url: string) {
  cache.set(key, url);
  if (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value!);
}

/**
 * Renders previews one at a time and only while they are still wanted, so a
 * 200-page script doesn't keep the iPad busy. `persist` also stores them.
 */
function thumbUrl(page: Page, width: number, persist: boolean, wanted: () => boolean): Promise<string | null> {
  const key = `${page.id}:${page.updatedAt}:${page.strokes.length}:${width}:${page.template}:${page.paper}`;
  const hit = cache.get(key);
  if (hit) return Promise.resolve(hit);
  const job = queue.then(async () => {
    if (!wanted()) return null;
    if (persist) {
      const saved = await (await db()).get("thumbs", page.id);
      if (saved?.key === key) {
        remember(key, saved.url);
        return saved.url;
      }
    }
    const long = Math.max(1, page.height / page.width);
    const c = await renderPageImage(page, width * Math.min(2, window.devicePixelRatio || 1) * long);
    const url = c.toDataURL("image/jpeg", 0.8);
    remember(key, url);
    if (persist) await (await db()).put("thumbs", { id: page.id, key, url }).catch(() => {});
    return url;
  });
  queue = job.catch(() => {});
  return job;
}

export function Thumb({ page, width, className, persist = false }: { page: Page; width: number; className?: string; persist?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { rootMargin: "250px" });
    io.observe(ref.current!);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!visible) return;
    let alive = true;
    const t = setTimeout(() => {
      thumbUrl(page, width, persist, () => alive).then((u) => alive && u && setUrl(u), () => {});
    }, 120);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [page, width, visible, persist]);

  return (
    <div
      ref={ref}
      className={className}
      style={{
        width,
        aspectRatio: `${page.width} / ${page.height}`,
        background: url ? `center / cover no-repeat url(${url})` : page.paper,
      }}
    />
  );
}
