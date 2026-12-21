import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// base "./" so the build works under any path (GitHub Pages, fly.io, artifact preview)
export default defineConfig({
  base: "./",
  plugins: [react()],
  build: { target: "es2022", chunkSizeWarningLimit: 2000 },
});
