import { defineConfig } from "@playwright/test";

// The backend runs without a key and with an empty folder of its own: everything here has to work without a model.
export default defineConfig({
  testDir: "e2e",
  workers: 2,
  use: { baseURL: "http://127.0.0.1:4199", channel: "chrome", viewport: { width: 1440, height: 940 } },
  webServer: {
    command: "rm -rf test-results/data && uv run ../../backend/server.py",
    url: "http://127.0.0.1:4199/api/health",
    env: { PORT: "4199", GEMINI_API_KEY: "", GOOGLE_API_KEY: "", STUDIO_DATA: "test-results/data" },
  },
});
