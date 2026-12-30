import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { parseSidSource } from "../../sidsource/dist/sidsource.js";
import { compileSidSourceToPrg, compileSidSourceToSid } from "../../sidsource/dist/sidSourceCompiler.js";

const doc = parseSidSource(`sidsource: 1.8
title: Recovery fixture
tempo: 120
voices:
  - id: 1
    waveform: triangle
    adsr: [0, 0, 12, 0]
    patterns:
      low: { length: 1, groove: "C3 G3 C3 G3" }
      high: { length: 1, groove: "C5 G5 C5 G5" }
songs:
  - { name: Low, timeline: [{ bars: 1, layers: { v1: low } }] }
  - { name: High, timeline: [{ bars: 1, layers: { v1: high } }] }
`);
const { prg } = compileSidSourceToPrg(doc, { song: 1 });
const { sid } = compileSidSourceToSid(doc, prg, { startSong: 1 });
const upload = (page, buffer = sid) => page.locator("#song-file").setInputFiles({
  name: "fixture.sid", mimeType: "application/octet-stream", buffer,
});
const sounding = (page, key) => expect.poll(() => page.evaluate((wanted) => {
  const player = window.sidSourcePlayer;
  const freq = player.frame?.regs?.[0] + 256 * player.frame?.regs?.[1];
  return player.current?.key === wanted && player.state === "playing" && player.frame?.peak > 0.01 && freq > 6000;
}, key)).toBe(true);

test("recovers the start song, plays both versions, and exports the edited score", async ({ page }, info) => {
  const uploads = [];
  page.on("request", (request) => {
    if (request.method() !== "GET" || request.postData()) uploads.push(request.url());
  });
  await page.goto("./");
  const start = Date.now();
  await upload(page);
  const editor = page.locator("#brought-score");
  await expect(editor).toHaveValue(/^sidsource: /);
  info.annotations.push({ type: "recovery time", description: `${Date.now() - start} ms` });
  await expect(page.locator("#recovered-note")).toContainText("First 10 seconds of song 2");
  await expect(page.locator("#losses-title")).toBeVisible();
  const recovered = await editor.inputValue();
  expect(recovered).toContain("C5");
  expect(recovered).not.toContain("C3");

  await page.locator("#sid-play").click();
  await sounding(page, "own");
  await page.locator("#brought-play").click();
  await sounding(page, "brought");

  // A valid large edit uses the same native textarea and compiles in the worker.
  const edited = recovered.replace(/^title:.*$/m, "title: Browser edit") + "# added in the editor\n".repeat(10_000);
  expect(edited).toContain("title: Browser edit");
  // Set the value directly: Playwright's fill takes minutes for this much text, unlike the textarea itself.
  await editor.evaluate((element, value) => {
    element.value = value;
    element.dispatchEvent(new Event("input"));
  }, edited);
  await expect(page.locator("#bring-status")).toHaveText("Compiled.");

  const yaml = page.waitForEvent("download");
  await page.locator("#brought-yaml").click();
  const yamlFile = await yaml;
  expect(yamlFile.suggestedFilename()).toBe("fixture.yaml");
  expect(readFileSync(await yamlFile.path(), "utf8")).toBe(edited);

  const program = page.waitForEvent("download");
  await page.locator('#brought [data-build="prg"]').click();
  const prgFile = await program;
  expect(prgFile.suggestedFilename()).toBe("fixture.prg");
  expect(readFileSync(await prgFile.path())).toEqual(compileSidSourceToPrg(parseSidSource(edited)).prg);
  expect(uploads).toEqual([]);
});

test("gives the command-line alternative when a SID produces no recoverable trace", async ({ page }) => {
  const silent = Buffer.from(sid);
  const offset = silent.readUInt16BE(6);
  const load = silent.readUInt16LE(offset);
  // Keep the compiled SID header and make both routines return before writing any registers.
  for (const address of [silent.readUInt16BE(10), silent.readUInt16BE(12)]) {
    silent[offset + 2 + address - load] = 0x60; // RTS
  }
  await page.goto("./");
  await upload(page, silent);
  await expect(page.locator("#sid-play")).toBeVisible();
  await expect(page.locator("#bring-status")).toHaveText(/^Score recovery failed,.*sidsource reconstruct --audible file\.sid.*\.$/);
  await expect(page.locator("#brought")).toBeHidden();
  await expect(page.locator("#recover-cancel")).toBeHidden();
});

test("cancels recovery and can open the same file again", async ({ page }) => {
  await page.goto("./");
  // Click as soon as the control is available, even on a fast machine.
  await page.evaluate(() => {
    const cancel = document.querySelector("#recover-cancel");
    const observer = new MutationObserver(() => {
      if (cancel.hidden) return;
      observer.disconnect();
      cancel.click();
    });
    observer.observe(cancel, { attributes: true, attributeFilter: ["hidden"] });
  });
  await upload(page);
  await expect(page.locator("#bring-status")).toHaveText("Recovery cancelled.");
  await expect(page.locator("#sid-play")).toBeVisible();
  await expect(page.locator("#brought")).toBeHidden();
  await upload(page);
  await expect(page.locator("#brought-score")).toHaveValue(/^sidsource: /);
});

test("replaces a running recovery and reports a timeout", async ({ page }) => {
  await page.clock.install();
  await page.addInitScript(() => {
    const NativeWorker = Worker;
    window.recoveries = [];
    window.Worker = class extends NativeWorker {
      constructor(url, options) {
        super(url, options);
        this.recovery = String(url).endsWith("/recover.worker.js");
        if (this.recovery) window.recoveries.push(this);
      }

      postMessage(...args) {
        // Leave recovery pending while the page's replacement and timeout run.
        if (!this.recovery) super.postMessage(...args);
      }

      terminate() {
        this.terminated = true;
        super.terminate();
      }
    };
  });
  await page.goto("./");
  await upload(page);
  await expect(page.locator("#recover-cancel")).toBeVisible();
  await upload(page);
  await expect.poll(() => page.evaluate(() => window.recoveries.map((worker) => Boolean(worker.terminated)))).toEqual([true, false]);
  await page.clock.fastForward(31_000);
  await expect(page.locator("#bring-status")).toHaveText(/^Score recovery timed out,.*sidsource reconstruct --audible file\.sid.*\.$/);
  expect(await page.evaluate(() => window.recoveries.every((worker) => worker.terminated))).toBe(true);
  await expect(page.locator("#sid-play")).toBeVisible();
  await expect(page.locator("#brought")).toBeHidden();
});
