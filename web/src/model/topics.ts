// Topics of an exam and how well each one went without looking. The next one to try is the
// one that went worst or was left alone for too long.
import type { TopicCheck } from "./types";

const DAY = 86_400_000;

/** One topic per line; a single line may also be separated by commas. */
export function topicsOf(text: string): string[] {
  let lines = text.split(/\r?\n/);
  if (lines.filter((l) => l.trim()).length === 1) lines = lines.join("").split(/[;,]\s+/);
  const seen = new Set<string>();
  return lines
    .map((l) => l.replace(/^\s*(?:[-*•–]|\d+[.)])\s+/, "").trim().slice(0, 300))
    .filter((l) => l && !seen.has(l.toLowerCase()) && !!seen.add(l.toLowerCase()))
    .slice(0, 100);
}

export interface TopicState {
  topic: string;
  /** oldest first */
  checks: TopicCheck[];
  /** 1 and more: it is time for this one */
  need: number;
}

export function topicStates(topics: string[], checks: TopicCheck[] = [], now = Date.now()): TopicState[] {
  return topics
    .map((topic, i) => {
      const mine = checks.filter((c) => c.topic.toLowerCase() === topic.toLowerCase()).sort((a, b) => a.at - b.at);
      const last = mine[mine.length - 1];
      let row = 0;
      while (row < mine.length && mine[mine.length - 1 - row].c === 2) row++;
      const wait = !last ? 0 : last.c === 0 ? 1 : last.c === 1 ? 3 : Math.min(28, 7 * 2 ** (row - 1));
      const need = last ? (now - last.at) / DAY / wait : 1.5;
      return { topic, checks: mine, need, i, c: last?.c ?? 0 };
    })
    .sort((a, b) => Number(b.need >= 1) - Number(a.need >= 1) || (a.need >= 1 ? b.need - a.need : a.c - b.c || b.need - a.need) || a.i - b.i)
    .map(({ topic, checks, need }) => ({ topic, checks, need }));
}

/** Trying again on the same day replaces what was said before. */
export function withCheck(checks: TopicCheck[] = [], topic: string, c: TopicCheck["c"], now = Date.now()): TopicCheck[] {
  const day = new Date(now).toDateString();
  return [...checks.filter((x) => x.topic.toLowerCase() !== topic.toLowerCase() || new Date(x.at).toDateString() !== day), { topic, at: now, c }];
}
