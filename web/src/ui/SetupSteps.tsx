import type { ReactNode } from "react";

/** How to store something on the server, once: only the owner can do it, and only at fly.io. */
export function SetupSteps({ name, value }: { name: string; value: ReactNode }) {
  return (
    <ol className="steps">
      <li>
        Auf <b>fly.io</b> anmelden und die App <b>{location.hostname.split(".")[0]}</b> öffnen.
      </li>
      <li>
        Links auf <b>Secrets</b> und ein neues Secret anlegen.
      </li>
      <li>
        Name: <b className="mono">{name}</b>, Wert: {value}
      </li>
      <li>Speichern, eine Minute warten und hier auf „Nochmal prüfen“ tippen.</li>
    </ol>
  );
}
