// Open models (Qwen, Mistral, Llama, …) through OpenRouter's OpenAI-compatible API.
// One key from openrouter.ai gives access to many open-weight models.

import type { HintLevel } from "../model/settings";
import {
  CHECK_SCHEMA,
  READ_SYSTEM,
  checkInstruction,
  contextText,
  liveInstruction,
  parseCheck,
  systemPrompt,
  type ChatTurn,
  type CheckResult,
  type PageContext,
} from "./claude";

const URL = "https://openrouter.ai/api/v1/chat/completions";

type Part = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };
type Msg = { role: "system" | "user" | "assistant"; content: string | Part[] };

export class OpenRouterError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

function headers(key: string) {
  return {
    Authorization: `Bearer ${key}`,
    "Content-Type": "application/json",
    "X-Title": "Meganotes",
  };
}

function pageParts(page: PageContext): Part[] {
  return [
    { type: "image_url", image_url: { url: `data:${page.mediaType};base64,${page.imageBase64}` } },
    { type: "text", text: contextText(page) },
  ];
}

async function fail(res: Response): Promise<never> {
  let msg = res.statusText;
  try {
    const j = await res.json();
    msg = j?.error?.message ?? msg;
  } catch {
    /* ignore */
  }
  throw new OpenRouterError(res.status, msg);
}

export function openRouterError(e: unknown): string | null {
  if (!(e instanceof OpenRouterError)) return null;
  if (e.status === 401) return "Der OpenRouter-Schlüssel ist ungültig. Bitte in den Einstellungen prüfen.";
  if (e.status === 402) return "Dein OpenRouter-Guthaben ist aufgebraucht.";
  if (e.status === 429) return "Zu viele Anfragen. Bitte kurz warten.";
  if (e.status === 404 || e.status === 400)
    return `Das Modell kann diese Anfrage nicht verarbeiten (${e.message}). Prüfe die Modell-ID und ob es Bilder versteht.`;
  return `Fehler von OpenRouter (${e.status}): ${e.message}`;
}

export async function orCheckPage(opts: {
  apiKey: string;
  model: string;
  level: HintLevel;
  page: PageContext;
  focus?: string;
  signal?: AbortSignal;
  live?: boolean;
}): Promise<CheckResult> {
  const messages: Msg[] = [
    {
      role: "system",
      content:
        systemPrompt(opts.level) +
        '\n\nAntworte bei Seitenprüfungen ausschließlich mit JSON im Format {"summary": string, "items": [{"kind": "error"|"hint"|"good", "text": string, "region": {"x": number, "y": number, "w": number, "h": number}}]}. Die Region ist relativ zur Bildgröße (0 bis 1).',
    },
    { role: "user", content: [pageParts(opts.page)[0], { type: "text", text: opts.live ? liveInstruction(opts.page) : checkInstruction(opts.page, opts.focus) }] },
  ];
  const body = (structured: boolean) =>
    JSON.stringify({
      model: opts.model,
      messages,
      max_tokens: 4000,
      ...(structured
        ? { response_format: { type: "json_schema", json_schema: { name: "seitenpruefung", strict: true, schema: CHECK_SCHEMA } } }
        : {}),
    });
  let res = await fetch(URL, { method: "POST", headers: headers(opts.apiKey), body: body(true), signal: opts.signal });
  // not every open model supports structured output: retry with plain JSON instructions
  if (res.status === 400 || res.status === 404) {
    res = await fetch(URL, { method: "POST", headers: headers(opts.apiKey), body: body(false), signal: opts.signal });
  }
  if (!res.ok) await fail(res);
  const j = await res.json();
  return parseCheck(String(j?.choices?.[0]?.message?.content ?? ""));
}

export async function orChat(opts: {
  apiKey: string;
  model: string;
  level: HintLevel;
  history: ChatTurn[];
  question: string;
  page?: PageContext;
  onText: (delta: string) => void;
  signal?: AbortSignal;
}): Promise<string> {
  const messages: Msg[] = [
    { role: "system", content: systemPrompt(opts.level) },
    ...opts.history.map((t) => ({ role: t.role, content: t.text })),
    {
      role: "user",
      content: [...(opts.page ? pageParts(opts.page) : []), { type: "text", text: opts.question }],
    },
  ];
  const res = await fetch(URL, {
    method: "POST",
    headers: headers(opts.apiKey),
    body: JSON.stringify({ model: opts.model, messages, max_tokens: 4000, stream: true }),
    signal: opts.signal,
  });
  if (!res.ok || !res.body) await fail(res);
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let full = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") return full;
      try {
        const j = JSON.parse(data);
        if (j.error) throw new OpenRouterError(j.error.code ?? 500, j.error.message ?? "Fehler");
        const d = j?.choices?.[0]?.delta?.content;
        if (d) {
          full += d;
          opts.onText(d);
        }
      } catch (e) {
        if (e instanceof OpenRouterError) throw e;
      }
    }
  }
  return full;
}

export async function orRead(opts: { apiKey: string; model: string; page: PageContext; signal?: AbortSignal }): Promise<string> {
  const messages: Msg[] = [
    { role: "system", content: READ_SYSTEM },
    { role: "user", content: [pageParts(opts.page)[0], { type: "text", text: "Schreib die Handschrift in diesem Bild ab." }] },
  ];
  const res = await fetch(URL, {
    method: "POST",
    headers: headers(opts.apiKey),
    body: JSON.stringify({ model: opts.model, messages, max_tokens: 4000 }),
    signal: opts.signal,
  });
  if (!res.ok) await fail(res);
  const j = await res.json();
  return String(j?.choices?.[0]?.message?.content ?? "").trim();
}

/** An answer in a given form, from pages that are pictures or text. */
export async function orJson(opts: {
  apiKey: string;
  model: string;
  system: string;
  parts: ({ image: string; type: string } | { text: string })[];
  task: string;
  schema: unknown;
  signal?: AbortSignal;
}): Promise<string> {
  const ask = (structured: boolean) =>
    fetch(URL, {
      method: "POST",
      headers: headers(opts.apiKey),
      signal: opts.signal,
      body: JSON.stringify({
        model: opts.model,
        max_tokens: 12000,
        messages: [
          { role: "system", content: `${opts.system}\n\nAntworte ausschließlich mit JSON nach diesem Schema: ${JSON.stringify(opts.schema)}` },
          {
            role: "user",
            content: [...opts.parts.map((p): Part => ("text" in p ? { type: "text", text: p.text } : { type: "image_url", image_url: { url: `data:${p.type};base64,${p.image}` } })), { type: "text", text: opts.task }],
          },
        ] satisfies Msg[],
        ...(structured ? { response_format: { type: "json_schema", json_schema: { name: "lernstoff", strict: true, schema: opts.schema } } } : {}),
      }),
    });
  let res = await ask(true);
  if (res.status === 400 || res.status === 404) res = await ask(false);
  if (!res.ok) await fail(res);
  const j = await res.json();
  return String(j?.choices?.[0]?.message?.content ?? "");
}
