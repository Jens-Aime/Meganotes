// Reading cards aloud with the voices the device has. Nothing is sent anywhere.

export const LANGUAGES: [code: string, name: string][] = [
  ["de-DE", "Deutsch"],
  ["en-GB", "Englisch"],
  ["fr-FR", "Französisch"],
  ["es-ES", "Spanisch"],
  ["it-IT", "Italienisch"],
  ["la", "Latein"],
  ["tr-TR", "Türkisch"],
  ["ru-RU", "Russisch"],
];

export type Which = "front" | "back";
const key = (deck: string, side: Which) => `meganotes.voice.${deck}.${side}`;

export const canSpeak = () => typeof speechSynthesis !== "undefined" && typeof SpeechSynthesisUtterance !== "undefined";

export function languageOf(deck: string, side: Which): string | null {
  try {
    const l = localStorage.getItem(key(deck, side));
    return LANGUAGES.some(([c]) => c === l) ? l : null;
  } catch {
    return null;
  }
}

export function setLanguage(deck: string, side: Which, code: string | null) {
  try {
    if (code) localStorage.setItem(key(deck, side), code);
    else localStorage.removeItem(key(deck, side));
  } catch {
    /* asks again next time */
  }
}

const plain = (l: string) => l.replace("_", "-").toLowerCase();

/** false if the device has no voice of its own for this language */
export function speak(text: string, code: string): boolean {
  const lang = code === "la" ? "it-IT" : code; // nobody speaks Latin; Italian comes closest
  const voices = speechSynthesis.getVoices();
  const fits = voices.filter((v) => plain(v.lang).split("-")[0] === lang.slice(0, 2));
  // some browsers offer voices that are made on a server
  const own = fits.filter((v) => v.localService);
  if (voices.length && !own.length) return false;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text.slice(0, 600));
  u.lang = lang;
  const voice = own.find((v) => v.default) ?? own.find((v) => plain(v.lang) === plain(lang)) ?? own[0];
  if (voice) u.voice = voice;
  u.rate = 0.92;
  speechSynthesis.speak(u);
  return true;
}

export const hush = () => canSpeak() && speechSynthesis.cancel();
