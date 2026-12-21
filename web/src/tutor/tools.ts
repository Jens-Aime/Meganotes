// Tools the tutor can use inside the notebook ("AI-first"): look at pages,
// write on pages, add pages, mark places and navigate.
import type Anthropic from "@anthropic-ai/sdk";
import type { PageContext } from "./claude";

export type Where = "below" | "top" | "new_page";

export interface TutorHost {
  /** called once before the tutor starts answering */
  beginTurn?(): void;
  pageCount(): number;
  currentPage(): number; // 1-based
  lookAtPage(n: number): Promise<PageContext | null>;
  writeOnPage(n: number, text: string, where: Where): Promise<number>; // returns page written to
  addPage(title?: string): Promise<number>;
  goToPage(n: number): void;
  /** returns how many cards were added */
  addCards(cards: { front: string; back: string }[]): Promise<number>;
  markRegion(n: number, r: { x: number; y: number; w: number; h: number }, kind: "error" | "hint" | "good", text: string): void;
}

export const TOOL_GUIDE = `
Du arbeitest direkt im Notizbuch und hast Werkzeuge:
- look_at_page: eine andere Seite ansehen (z. B. frühere Aufgaben oder Mitschriften).
- write_on_page: getippten Text auf eine Seite schreiben (z. B. Übungsaufgaben, eine kurze Zusammenfassung, eine Formel zum Merken). Schreibe nur, wenn die Person darum bittet oder es eindeutig hilft. Schreib keine Lösungen auf die Seite, wenn die Hilfestufe das nicht erlaubt.
- add_page: eine neue leere Seite anlegen (z. B. für Übungen).
- go_to_page: zu einer Seite springen, wenn du über sie sprichst.
- create_flashcards: Karteikarten zum Lernen anlegen. Eine Karte fragt genau eine Sache ab, die Antwort ist kurz. Nimm nur Inhalte, die auf der Seite stehen oder um die die Person bittet.
- mark_region: eine Stelle auf einer Seite markieren und kommentieren.
Sag in deiner Antwort kurz, was du im Notizbuch getan hast.`;

export const TOOLS: Anthropic.Beta.BetaTool[] = [
  {
    name: "look_at_page",
    description: "Zeigt dir ein Bild einer Seite dieses Notizbuchs (Seitennummer ab 1).",
    input_schema: {
      type: "object",
      properties: { page: { type: "integer", description: "Seitennummer, ab 1" } },
      required: ["page"],
    },
  },
  {
    name: "write_on_page",
    description:
      "Schreibt getippten Text auf eine Seite. Zeilenumbrüche mit \\n. Formeln einfach lesbar (x², √, a/b). 'below' = unter den bisherigen Inhalt, 'top' = oben auf die Seite, 'new_page' = auf eine neue Seite am Ende.",
    input_schema: {
      type: "object",
      properties: {
        page: { type: "integer", description: "Seitennummer ab 1; weglassen = aktuelle Seite" },
        text: { type: "string" },
        where: { type: "string", enum: ["below", "top", "new_page"] },
      },
      required: ["text"],
    },
  },
  {
    name: "add_page",
    description: "Legt nach der aktuellen Seite eine neue Seite an und springt dorthin. Optional mit Überschrift.",
    input_schema: {
      type: "object",
      properties: { title: { type: "string" } },
      required: [],
    },
  },
  {
    name: "go_to_page",
    description: "Springt zu einer Seite (ab 1).",
    input_schema: { type: "object", properties: { page: { type: "integer" } }, required: ["page"] },
  },
  {
    name: "create_flashcards",
    description: "Legt Karteikarten in diesem Heft an, die die Person später abgefragt bekommt. Formeln einfach lesbar (x², √, a/b), kein LaTeX.",
    input_schema: {
      type: "object",
      properties: {
        cards: {
          type: "array",
          items: {
            type: "object",
            properties: { front: { type: "string", description: "Frage oder Begriff" }, back: { type: "string", description: "kurze Antwort" } },
            required: ["front", "back"],
          },
        },
      },
      required: ["cards"],
    },
  },
  {
    name: "mark_region",
    description:
      "Markiert einen Bereich auf einer Seite mit einem nummerierten Kommentar. Koordinaten relativ zur Seitengröße (0 bis 1), x/y = obere linke Ecke.",
    input_schema: {
      type: "object",
      properties: {
        page: { type: "integer" },
        x: { type: "number" },
        y: { type: "number" },
        w: { type: "number" },
        h: { type: "number" },
        kind: { type: "string", enum: ["error", "hint", "good"] },
        text: { type: "string" },
      },
      required: ["x", "y", "w", "h", "kind", "text"],
    },
  },
];

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/** Runs one tool call. Returns the tool_result content and a short label for the chat. */
export async function runTool(
  host: TutorHost,
  name: string,
  input: Record<string, unknown>,
): Promise<{ content: Anthropic.Beta.BetaToolResultBlockParam["content"]; label: string; isError?: boolean }> {
  const count = host.pageCount();
  const pageArg = (v: unknown) => {
    const n = Math.round(num(v) ?? host.currentPage());
    if (n < 1 || n > count) throw new Error(`Seite ${n} gibt es nicht (das Notizbuch hat ${count} Seiten).`);
    return n;
  };
  try {
    switch (name) {
      case "look_at_page": {
        const n = pageArg(input.page);
        const ctx = await host.lookAtPage(n);
        if (!ctx) throw new Error("Seite konnte nicht geladen werden.");
        return {
          label: `Seite ${n} angesehen`,
          content: [
            { type: "image", source: { type: "base64", media_type: ctx.mediaType, data: ctx.imageBase64 } },
            { type: "text", text: `${ctx.label}${ctx.pdfText ? `\n${ctx.pdfText.slice(0, 4000)}` : ""}` },
          ],
        };
      }
      case "write_on_page": {
        const text = String(input.text ?? "").trim();
        if (!text) throw new Error("Kein Text angegeben.");
        const where = (["below", "top", "new_page"].includes(String(input.where)) ? input.where : "below") as Where;
        const n = where === "new_page" ? count : pageArg(input.page);
        const written = await host.writeOnPage(n, text, where);
        return { label: `Auf Seite ${written} geschrieben`, content: `Text steht jetzt auf Seite ${written}.` };
      }
      case "add_page": {
        const n = await host.addPage(typeof input.title === "string" ? input.title : undefined);
        return { label: `Seite ${n} angelegt`, content: `Neue Seite ${n} angelegt, sie wird jetzt angezeigt.` };
      }
      case "go_to_page": {
        const n = pageArg(input.page);
        host.goToPage(n);
        return { label: `Zu Seite ${n} gesprungen`, content: `Seite ${n} wird angezeigt.` };
      }
      case "create_flashcards": {
        const cards = (Array.isArray(input.cards) ? input.cards : [])
          .map((c) => ({ front: String(c?.front ?? "").trim().slice(0, 2000), back: String(c?.back ?? "").trim().slice(0, 2000) }))
          .filter((c) => c.front && c.back)
          .slice(0, 40);
        if (!cards.length) throw new Error("Keine vollständigen Karten angegeben.");
        const k = await host.addCards(cards);
        return { label: `${k} ${k === 1 ? "Karteikarte" : "Karteikarten"} angelegt`, content: `${k} Karten angelegt. Die Person findet sie im Menü „…“ unter „Karteikarten“.` };
      }
      case "mark_region": {
        const n = pageArg(input.page);
        const kind = (["error", "hint", "good"].includes(String(input.kind)) ? input.kind : "hint") as "error" | "hint" | "good";
        const c = (v: unknown) => Math.max(0, Math.min(1, num(v) ?? 0));
        host.markRegion(n, { x: c(input.x), y: c(input.y), w: Math.max(0.02, c(input.w)), h: Math.max(0.015, c(input.h)) }, kind, String(input.text ?? ""));
        return { label: `Stelle auf Seite ${n} markiert`, content: "Markiert." };
      }
      default:
        throw new Error(`Unbekanntes Werkzeug ${name}`);
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { label: `Fehler: ${msg}`, content: msg, isError: true };
  }
}
