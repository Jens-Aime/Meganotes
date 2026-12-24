import { tell } from "./ask";

// A tap that leads to nothing must not stay silent: whatever nobody else has caught is said here.
// Work in the background reports its own problems and never opens a window while someone is writing.

const RECENT = 5000;

export function reportFailures() {
  let tapped = -Infinity;
  let showing = false;
  const tap = () => void (tapped = performance.now());
  const failed = async (e: PromiseRejectionEvent) => {
    const name = (e.reason as DOMException | undefined)?.name;
    // cancelled by the person or not allowed by the device
    if (name === "AbortError" || name === "NotAllowedError") return;
    if (showing || performance.now() - tapped > RECENT) return;
    showing = true;
    if (name === "QuotaExceededError") await tell("Der Speicher ist voll", "Mach auf diesem Gerät Platz frei und versuch es dann noch einmal.");
    else await tell("Das hat nicht geklappt", "Bitte versuch es noch einmal.");
    showing = false;
  };
  window.addEventListener("click", tap, true);
  window.addEventListener("unhandledrejection", failed);
  return () => {
    window.removeEventListener("click", tap, true);
    window.removeEventListener("unhandledrejection", failed);
  };
}
