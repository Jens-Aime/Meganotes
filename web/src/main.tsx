import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { ErrorBoundary } from "./ui/ErrorBoundary";
import { requestPersistence } from "./model/db";
import { workerUrl } from "./pdf/pdf";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);

requestPersistence();

if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", async () => {
    try {
      await navigator.serviceWorker.register("./sw.js");
      await navigator.serviceWorker.ready;
      // Keep the running version for offline use right from the first start
      // (files loaded before the service worker was active are not cached yet)
      // and drop files of older versions.
      // The parts loaded on demand, too: after an update the server no longer has those of the running version.
      await Promise.all([import("./tutor/make"), import("jsqr")]);
      const cache = await caches.open("meganotes-v3");
      const here = performance
        .getEntriesByType("resource")
        .map((e) => e.name)
        .filter((u) => u.startsWith(new URL("./assets/", document.baseURI).href));
      const keep = new Set([...here, new URL(workerUrl, document.baseURI).href]);
      for (const u of keep) if (!(await cache.match(u, { ignoreVary: true }))) await cache.add(u);
      for (const r of await cache.keys()) if (r.url.includes("/assets/") && !keep.has(r.url)) await cache.delete(r);
    } catch {
      /* offline support is optional */
    }
  });
}
