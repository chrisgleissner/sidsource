// Measures how the first view starts and how close its picture is to its sound, in Chromium:
// `npm run build:site && node site/measure.mjs`. Options: --runs=5, --latency=0.2 (simulated output latency, seconds),
// --wait=2500 (milliseconds between loading the page and the visitor's first pointer movement),
// --approach=400 (milliseconds the pointer takes to reach the button; 0 clicks without any earlier movement),
// --gpu=1 (draw with the graphics processor; without it the canvases are drawn in software, which is much slower).
// DevTools slows the page's own thread only, not the render worker or the audio thread.
import { chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const site = dirname(fileURLToPath(import.meta.url));
const option = (name, fallback) => Number(process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1] ?? fallback);
const RUNS = option("runs", 5);
const LATENCY = option("latency", 0);
const WAIT = option("wait", 2500);
const PORT = option("port", 4181);
const APPROACH = option("approach", 400);

const server = spawn(process.execPath, [join(site, "serve.mjs")], { env: { ...process.env, PORT }, stdio: ["ignore", "pipe", "inherit"] });
await new Promise((resolve) => server.stdout.once("data", resolve));
const browser = await chromium.launch(option("gpu", 0) ? { channel: "chromium", args: ["--enable-gpu", "--use-angle=gl", "--ignore-gpu-blocklist"] } : {});
try {
  for (const slow of [1, 4]) {
    const runs = [];
    for (let run = 0; run < RUNS; run++) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      await page.route("**/probe-tap.js", (route) => route.fulfill({ path: join(site, "test/tap.js"), contentType: "text/javascript" }));
      const answers = [];
      page.on("response", (response) => answers.push(response));
      const session = await page.context().newCDPSession(page);
      await session.send("Emulation.setCPUThrottlingRate", { rate: slow });
      await page.addInitScript(`window.__latency = ${LATENCY}`);
      await page.addInitScript({ path: join(site, "test/probe.js") });
      await page.goto(`http://127.0.0.1:${PORT}/sidwave/`);
      await page.waitForTimeout(WAIT);
      // The first view before any sign of a visitor, compressed as GitHub Pages serves it.
      let bytes = 0;
      for (const answer of answers) {
        const body = await answer.body().catch(() => Buffer.alloc(0));
        bytes += /text|javascript|json|svg/.test(answer.headers()["content-type"]) ? gzipSync(body).length : body.length;
      }
      if (APPROACH) {
        await page.mouse.move(900, 500);
        await page.mouse.move(600, 420, { steps: 5 });
        await page.waitForTimeout(APPROACH);
      }
      await page.click("#hero-play");
      await page.waitForFunction(() => window.__probe.first !== undefined, undefined, { timeout: 60000 });
      await page.waitForTimeout(5000);
      runs.push({ ...(await page.evaluate(() => window.__probe.report())), kilobytes: bytes / 1024 });
      await page.close();
    }
    const middle = (key) => {
      const values = runs.map((r) => r[key]).sort((a, b) => a - b);
      const value = values[values.length >> 1];
      return value === undefined ? "none" : Math.round(value);
    };
    console.log(`CPU ${slow}x slower, median of ${RUNS}: click to sound ${middle("sound")} ms, click to moving trace ${middle("trace")} ms, `
      + `picture ahead of sound ${middle("ahead")} ms (2 % ${middle("aheadLow")}, 98 % ${middle("aheadHigh")}), ${middle("rate")} pictures/s, `
      + `${Math.max(...runs.map((r) => r.gaps))} silent blocks, device latency ${middle("outputLatency")} ms at ${middle("sampleRate")} Hz, `
      + `${middle("kilobytes")} KiB before the first pointer movement`);
  }
} finally {
  await browser.close();
  server.kill();
}
