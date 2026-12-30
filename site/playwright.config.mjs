// Browser tests of the built page: `npm run build:site && npm run test:site`.
import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.PORT ?? 4180);

export default defineConfig({
  testDir: "test",
  outputDir: "../test-results",
  timeout: 90_000,
  expect: { timeout: 30_000 },
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: Number(process.env.SITE_WORKERS ?? 2),
  reporter: [["list"]],
  use: { baseURL: `http://127.0.0.1:${PORT}/sidsource/` },
  projects: [
    { name: "chromium", use: devices["Desktop Chrome"] },
    { name: "firefox", use: devices["Desktop Firefox"] },
    { name: "webkit", use: devices["Desktop Safari"] },
  ],
  webServer: { command: "node serve.mjs", env: { PORT: String(PORT) }, url: `http://127.0.0.1:${PORT}/sidsource/` },
});
