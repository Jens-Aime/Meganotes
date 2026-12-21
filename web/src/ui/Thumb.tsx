import { useEffect, useState } from "react";
import type { Page } from "../model/types";
import { renderPageImage } from "../ink/pageRender";

const cache = new Map<string, string>();
let queue: Promise<unknown> = Promise.resolve();

/** Renders thumbnails one at a time so a big notebook doesn't freeze the iPad. */
function thumbUrl(page: Page, width: number): Promise<string> {
  const key = `${page.id}:${page.updatedAt}:${page.strokes.length}:${width}:${page.template}:${page.paper}`;
  const hit = cache.get(key);
  if (hit) return Promise.resolve(hit);
  const job = queue.then(async () => {
    const c = await renderPageImage(page, width * Math.min(2, window.devicePixelRatio || 1) * (page.height / page.width));
    const url = c.toDataURL("image/jpeg", 0.8);
    cache.set(key, url);
    return url;
  });
  queue = job.catch(() => {});
  return job;
}

export function Thumb({ page, width, className }: { page: Page; width: number; className?: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const t = setTimeout(() => {
      thumbUrl(page, width).then((u) => alive && setUrl(u), () => {});
    }, 120);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [page, width]);
  return (
    <div
      className={className}
      style={{
        width,
        aspectRatio: `${page.width} / ${page.height}`,
        background: url ? `center / cover no-repeat url(${url})` : page.paper,
      }}
    />
  );
}
