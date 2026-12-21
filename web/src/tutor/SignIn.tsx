import { useState } from "react";
import { signIn } from "./account";

/** Access code for the built-in AI, once per device. */
export function SignIn() {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="sign-in"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy || !code.trim()) return;
        setBusy(true);
        setError(await signIn(code));
        setBusy(false);
      }}
    >
      <div className="row">
        <input
          className="text-input"
          type="password"
          autoComplete="current-password"
          placeholder="Zugangscode"
          aria-label="Zugangscode"
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
        <button className="btn primary" disabled={busy || !code.trim()}>
          {busy ? "Prüfe …" : "Freischalten"}
        </button>
      </div>
      {error && (
        <p className="hint error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
