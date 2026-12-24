import { Component, type ReactNode } from "react";
import { flushAll } from "../model/saver";

/** Instead of a blank screen: say what happened, save, and offer a way back. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error(error);
    void flushAll().catch(() => {});
  }

  render() {
    if (!this.state.error) return this.props.children;
    const leave = async (toLibrary: boolean) => {
      await flushAll().catch(() => {});
      if (toLibrary) history.replaceState(null, "", location.pathname);
      location.reload();
    };
    return (
      <div className="empty crash" role="alert">
        <h2>Da ist etwas schiefgelaufen</h2>
        <p>Deine Hefte liegen weiter auf diesem Gerät. Lade die App neu, dann geht es weiter.</p>
        <div className="row">
          <button className="btn primary" onClick={() => void leave(false)}>
            Neu laden
          </button>
          <button className="btn" onClick={() => void leave(true)}>
            Zur Bibliothek
          </button>
        </div>
        <p className="hint">{this.state.error.message}</p>
      </div>
    );
  }
}
