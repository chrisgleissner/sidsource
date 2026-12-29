// Renews the recordings from the running page: `npm run build:site && npm run record:site`, then build again to copy
// them into the page. Needs Chromium (Playwright) and ffmpeg.
//
// Writes site/assets/hero-{wide,narrow}.{webm,mp4,jpg}, site/assets/social.png and doc/media/sidsource.gif.
import { chromium } from "@playwright/test";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const site = dirname(fileURLToPath(import.meta.url));
const assets = join(site, "assets");
const media = join(site, "../doc/media");
const work = process.env.RECORD_DIR ?? mkdtempSync(join(tmpdir(), "sidsource-record-"));
mkdirSync(media, { recursive: true });
mkdirSync(work, { recursive: true });
const PORT = 4179;
const SECONDS = 6;
const FPS = 12;

const server = spawn(process.execPath, [join(site, "serve.mjs")], { env: { ...process.env, PORT }, stdio: ["ignore", "pipe", "inherit"] });
await new Promise((resolve) => server.stdout.once("data", resolve));
const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
const ffmpeg = (...args) => execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...args]);

async function open(viewport, scale = 1) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: scale, bypassCSP: true });
  await page.goto(`http://127.0.0.1:${PORT}/sidsource/`);
  await page.click("#hero-play");
  // The first picture of a recording is its still image, so it starts where all three voices are sounding.
  await page.waitForFunction(() => {
    const player = window.sidSourcePlayer;
    const loud = (samples) => {
      const last = samples.subarray(-1024);
      return Math.max(...last) - Math.min(...last) > 0.15;
    };
    return player.state === "playing" && player.seconds > 1.5 && player.frame.voices.every(loud);
  }, undefined, { timeout: 60000, polling: "raf" });
  return page;
}

async function record(name, viewport) {
  const page = await open(viewport);
  await page.addStyleTag({ content: ".player { display: none !important } .live { border: 0 !important; border-radius: 0 !important; box-shadow: none !important }" });
  const box = await page.locator(".live").boundingBox();
  const even = (n) => Math.floor(n / 2) * 2;
  const clip = { x: box.x, y: box.y, width: even(box.width), height: even(box.height) };
  const frames = [];
  const session = await page.context().newCDPSession(page);
  session.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    frames.push({ data, at: metadata.timestamp });
    session.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });
  await session.send("Page.startScreencast", { format: "png" });
  await page.waitForTimeout(SECONDS * 1000 + 200);
  await session.send("Page.stopScreencast");
  const list = frames.map((frame, i) => {
    const file = join(work, `${name}-${String(i).padStart(4, "0")}.png`);
    writeFileSync(file, Buffer.from(frame.data, "base64"));
    return `file '${file}'\nduration ${((frames[i + 1]?.at ?? frame.at + 1 / FPS) - frame.at).toFixed(4)}`;
  });
  const concat = join(work, `${name}.txt`);
  writeFileSync(concat, list.join("\n"));
  const input = ["-f", "concat", "-safe", "0", "-i", concat, "-t", String(SECONDS), "-an"];
  const cut = `crop=${clip.width}:${clip.height}:${Math.round(clip.x)}:${Math.round(clip.y)},fps=${FPS}`;
  ffmpeg(...input, "-vf", cut, "-c:v", "libvpx-vp9", "-b:v", "0", "-crf", "55", "-pix_fmt", "yuv420p", join(assets, `hero-${name}.webm`));
  ffmpeg(...input, "-vf", cut, "-c:v", "libx264", "-crf", "34", "-preset", "veryslow", "-pix_fmt", "yuv420p", "-movflags", "+faststart", join(assets, `hero-${name}.mp4`));
  ffmpeg(...input, "-vf", cut, "-frames:v", "1", "-q:v", "6", join(assets, `hero-${name}.jpg`));
  if (name === "wide") {
    ffmpeg(...input, "-vf", `${cut.replace(`fps=${FPS}`, "fps=10")},split[a][b];[a]palettegen=max_colors=64[p];[b][p]paletteuse=dither=none`, join(media, "sidsource.gif"));
  }
  console.log(`${name}: ${clip.width} x ${clip.height}, ${frames.length} frames captured`);
  await page.close();
}

try {
  await record("wide", { width: 1280, height: 800 });
  await record("narrow", { width: 390, height: 1400 });
  const page = await open({ width: 1200, height: 630 });
  await page.addStyleTag({ content: ".player, figcaption, .aside, .actions, .top nav { display: none !important } .hero { padding-top: 0 !important } .scope { height: 88px !important }" });
  await page.screenshot({ path: join(assets, "social.png") });
} finally {
  await browser.close();
  server.kill();
}
