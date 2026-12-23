// A notebook to look around in. Whoever sees Meganotes for the first time gets what it is about
// from three pages and a few cards, made with the same methods as everybody's own.
import type { Tie } from "./pages";
import { journey, palacePages, SCENES, tiePages, type Made } from "./pages";

const TIES: Tie[] = [
  { term: "Mitochondrien", meaning: "Liefern der Zelle Energie", s: "🔋", name: "Kraftwerk" },
  { term: "Gleichung", meaning: "Beide Seiten sind gleich viel wert", s: "⚖️", name: "Waage" },
  { term: "Inflation", meaning: "Geld verliert an Wert", s: "🎈", name: "Luftballon" },
];
const PLANETS: [string, string][] = [["Merkur", "🌡️"], ["Venus", "❤️"], ["Erde", "🌍"], ["Mars", "🔴"], ["Jupiter", "⚡"], ["Saturn", "🪐"], ["Uranus", "❄️"], ["Neptun", "🔱"]];

export async function example(): Promise<Made> {
  const ties = await tiePages(TIES);
  const palace = await palacePages(journey(SCENES[0], PLANETS.map(([term, s]): Tie => ({ term, meaning: "", s, name: "" }))));
  return { name: "Beispiel", pages: [...ties.pages, ...palace.pages], cards: [...(ties.cards ?? []), ...(palace.cards ?? [])] };
}
