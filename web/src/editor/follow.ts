import { hitItem } from "../ink/items";
import { getNotebook, getPage } from "../model/db";
import { targetOf, type Target } from "../model/jump";
import type { Page, TextItem } from "../model/types";

/** The link under a tap. */
export function linkAt(page: Page, x: number, y: number): Target | null {
  const t = (page.items ?? []).findLast((i): i is TextItem => i.type === "text" && hitItem(i, x, y, 6));
  return t ? targetOf(t) : null;
}

/** The notebook (and page) in the library; null if it isn't there any more. */
export async function findTarget(to: Exclude<Target, { url: string }>): Promise<{ id: string; page?: number } | null> {
  const id = "notebook" in to ? to.notebook : (await getPage(to.page))?.notebookId;
  const nb = id ? await getNotebook(id) : null;
  if (!nb || nb.trashedAt) return null;
  if ("notebook" in to) return { id: nb.id };
  const page = nb.pageIds.indexOf(to.page);
  return page < 0 ? null : { id: nb.id, page };
}
