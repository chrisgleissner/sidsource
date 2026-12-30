import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { parseSidFile } from "../../sidsource/dist/sidFile.js";
import { parseSidSource } from "../../sidsource/dist/sidsource.js";
import { compileSidSourceToPrg } from "../../sidsource/dist/sidSourceCompiler.js";
import { HEADLINE } from "../songs.mjs";

const headline = readFileSync(new URL(`../../sidsource/data/sound/examples/${HEADLINE.name}.yaml`, import.meta.url), "utf8");

let problems;
test.beforeEach(({ page }) => {
  problems = [];
  page.on("console", (message) => message.type() === "error" && problems.push(message.text()));
  page.on("pageerror", (error) => problems.push(error.message));
});
test.afterEach(() => expect(problems).toEqual([]));

const now = (page) => page.evaluate(() => {
  const player = window.sidSourcePlayer;
  return { state: player.state, key: player.current?.key, step: player.current?.step, seconds: player.seconds, peak: player.frame?.peak ?? 0 };
});
const playing = (page, step) => expect.poll(async () => {
  const at = await now(page);
  return at.state === "playing" && at.key === "build" && at.step === step && at.peak > 0.01;
}, { timeout: 60_000 }).toBe(true);
/** The text of the lines that carry a mark. */
const marked = (page, name) => page.locator("#the-score").evaluate((section, kind) => {
  const lines = section.querySelector("textarea").value.split("\n");
  return [...section.querySelectorAll(`.marks .${kind}`)].map((mark) => lines[Number(mark.dataset.line)]);
}, name);

test("shows the score of the headline song with its facts", async ({ page }) => {
  await page.goto("./");
  await page.locator("#the-score").scrollIntoViewIfNeeded();
  await expect(page.locator("#song-score")).toHaveValue(headline);
  // It opens at an instrument that has all three tables.
  await expect.poll(async () => (await marked(page, "jump"))[0]).toBe("  bass:");
  const prg = compileSidSourceToPrg(parseSidSource(headline)).prg.length;
  await expect(page.locator(".tune-facts")).toContainText(`${prg.toLocaleString("en-US")} bytes`);
  await expect(page.locator(".tune-facts")).toContainText(`${Object.keys(parseSidSource(headline).instruments).length}`);
  for (const [chip, word] of [["Wave table", "wavetable:"], ["Pulse table", "pulsetable:"], ["Filter table", "filtertable:"], ["Pattern", "intro:"], ["Order", "timeline:"]]) {
    await page.getByRole("button", { name: chip, exact: true }).click();
    expect((await marked(page, "jump"))[0], chip).toContain(word);
  }
});

test("a step takes over at the next bar line without stopping", async ({ page }) => {
  await page.goto("./");
  await page.locator('[data-step="1"]').click();
  await playing(page, 1);
  await page.evaluate(() => {
    const player = window.sidSourcePlayer;
    window.__states = [];
    window.__switched = [];
    player.onChange((kind) => { if (kind === "state") window.__states.push(player.state); });
    const change = player.switch;
    player.switch = async (track) => {
      const at = await change(track);
      window.__switched.push({ at, bar: track.loop.bar });
      return at;
    };
  });
  for (const step of [5, 2, 4]) {
    const before = (await now(page)).seconds;
    await page.locator(`[data-step="${step}"]`).click();
    await playing(page, step);
    // The same tune goes on: the position only advances (or has come round).
    const after = (await now(page)).seconds;
    expect(after > before || after < 4).toBe(true);
  }
  const { states, switched } = await page.evaluate(() => ({ states: window.__states, switched: window.__switched }));
  expect(states.filter((s) => s !== "playing")).toEqual([]);
  expect(switched).toHaveLength(3);
  for (const { at, bar } of switched) expect(Math.abs(at / bar - Math.round(at / bar))).toBeLessThan(0.001);
});

test("marks what a step adds and what is playing, and takes edits", async ({ page }) => {
  await page.goto("./");
  await page.locator('[data-step="3"]').click();
  await playing(page, 3);
  expect((await marked(page, "new")).join("\n")).toContain("adsr:");
  await expect.poll(async () => (await marked(page, "playing")).length).toBeGreaterThan(0);
  const score = page.locator("#song-score");
  await score.fill((await score.inputValue()).replace("tempo: 136.7", "tempo: 150"));
  await expect(page.locator("#score-status")).toContainText("Compiled");
  // The edited step is what plays from the next bar line.
  await expect.poll(() => page.evaluate(() => window.sidSourcePlayer.current.duration)).toBeLessThan(13);
  const download = page.waitForEvent("download");
  await page.locator("#score-sid").click();
  const file = new Uint8Array(readFileSync(await (await download).path()));
  expect(parseSidFile(file).name).toBe("Neon Run");
});

test("shows the field and the register under each control", async ({ page }) => {
  await page.goto("./");
  await page.locator("#attack").fill("5");
  await expect(page.locator('[data-values="adsr"]')).toContainText("adsr: [5, 8, 8, 9]");
  await expect(page.locator('[data-values="adsr"]')).toContainText("$D405 = $58  $D406 = $89");
  await expect(page.locator('[data-values="wave"]')).toContainText(/\$D404\s=\s\$4[01]/);
  await page.locator("#speed").fill("5");
  await page.locator("#chord-play").click();
  await expect(page.locator("#chord-code")).toContainText("frame_rate: 1 ");
  await expect(page.locator("#chord-regs")).toContainText(/\$D400\s=\s\$[0-9A-F]{2}\s+\$D401\s=\s\$[0-9A-F]{2}/);
});

test("the first view stays under 300 KB", async ({ page }) => {
  let bytes = 0;
  const seen = [];
  page.on("response", (response) => seen.push(response.body().then((body) => { bytes += body.length; }, () => {})));
  await page.goto("./");
  await page.waitForLoadState("networkidle");
  await Promise.all(seen);
  expect(bytes).toBeGreaterThan(50_000);
  expect(bytes).toBeLessThan(300 * 1024);
});
