import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const backend = "http://127.0.0.1:4188";

export default defineConfig({
  plugins: [react()],
  base: "/studio/",
  publicDir: false, // the backend serves ../public itself
  build: { outDir: "../public/studio", emptyOutDir: true, chunkSizeWarningLimit: 1200 },
  server: { proxy: { "/api": backend, "/fonts": backend, "/canvas": backend, "/audio-worklet.js": backend, "/ws": { target: backend, ws: true } }, fs: { allow: [".."] } },
  test: { environment: "jsdom", include: ["src/**/*.test.ts*"] },
});
