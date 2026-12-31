import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { EXPORT, LABELS, OPEN } from "../offered.mjs";
import { convert } from "../../sidsource/dist/interchange/convert.js";
import { lossLines } from "../../sidsource/dist/interchange/lossLines.js";
import { fixture } from "./fixtures.mjs";

test.describe("the converters in the browser give the score of the command line", () => {
  for (const format of OPEN) {
    test(format, async ({ page }) => {
      const { name, bytes, score } = await fixture(format);
      await page.goto("./");
      const source = await page.evaluate(async ([data, file, id]) => {
        const worker = new Worker("compiler.worker.js", { type: "module" });
        const answer = new Promise((resolve, reject) => {
          worker.onmessage = ({ data: reply }) => resolve(reply);
          worker.onerror = () => reject(new Error("the worker did not load"));
        });
        worker.postMessage({ id: 1, op: "import", bytes: new Uint8Array(data), name: file, format: id });
        const reply = await answer;
        worker.terminate();
        return reply.ok ? reply.result.source : `ERROR ${reply.error.message}`;
      }, [[...bytes], name, format]);
      expect(source).toBe(score);
    });
  }
});

test.describe("bring a song you know", () => {
  const opens = OPEN.length ? test : test.skip;
  opens("the example becomes a score that plays and is written again", async ({ page }) => {
    await page.goto("./");
    await page.locator("#example").click();
    await expect(page.locator("#brought-score")).toHaveValue(/^sidsource: /m);
    await expect(page.locator("#losses-title")).toBeVisible();
    await page.locator("#brought-play").click();
    await expect.poll(() => page.evaluate(() => {
      const player = window.sidSourcePlayer;
      return player.current?.key === "brought" && player.state === "playing" && (player.frame?.peak ?? 0) > 0.01;
    })).toBe(true);
    const download = page.waitForEvent("download");
    await page.locator('[data-export="goattracker"]').click();
    const written = readFileSync(await (await download).path());
    expect(written.subarray(0, 4).toString()).toBe("GTS5");
    // What the .sng cannot hold is listed, lost first, five at a time.
    await expect(page.locator("#losses-title")).toHaveText("Changed or lost in the .sng file");
    await expect(page.locator("#loss-list li").first()).toHaveText(/^(lost|changed) /);
  });

  opens("lists what a file loses on the way in, lost first and five at a time", async ({ page }) => {
    const { name, bytes } = await fixture("midi");
    const { losses } = await convert(Uint8Array.from(bytes), { from: "midi", to: "sidsource", inputName: name });
    const expected = lossLines(losses);
    expect(expected.length).toBeGreaterThan(0);
    await page.goto("./");
    await page.locator("#song-file").setInputFiles({ name, mimeType: "audio/midi", buffer: bytes });
    await expect(page.locator("#loss-list li")).toHaveCount(expected.length);
    expect(await page.locator("#loss-list li:visible").count()).toBe(Math.min(5, expected.length));
    const severities = await page.locator("#loss-list b").allTextContents();
    expect(severities).toEqual([...severities].sort((a, b) => (a === "lost" ? 0 : 1) - (b === "lost" ? 0 : 1)));
    if (expected.length > 5) {
      await page.locator("#loss-all").click();
      await expect(page.locator("#loss-list li:visible")).toHaveCount(expected.length);
    }
  });

  test("the page offers exactly the formats of its list", async ({ page }) => {
    await page.goto("./");
    const extensions = (ids) => ids.map((id) => LABELS[id].extension);
    await expect(page.locator("#song-file")).toHaveAttribute("accept", [...extensions(OPEN), ".sid"].join(","));
    expect(await page.locator("#brought [data-export]").evaluateAll((all) => all.map((b) => b.dataset.export))).toEqual(EXPORT);
    await expect(page.locator(".flow")).toHaveCount(OPEN.length ? 1 : 0);
    await expect(page.locator("#example")).toBeVisible({ visible: OPEN.length > 0 });
    if (!OPEN.length) return;
    await expect(page.locator(".flow div").first().locator("code")).toHaveText(extensions(OPEN));
    await expect(page.locator(".flow div").last().locator("code")).toHaveText([...extensions(EXPORT), ".sid", ".prg"]);
    for (const id of OPEN.filter((f) => f !== "midi")) await expect(page.locator(".hero .what")).toContainText(LABELS[id].name);
  });

  opens("a file of each format can be opened by hand, and a broken one gets one sentence", async ({ page }) => {
    await page.goto("./");
    for (const format of OPEN) {
      const { name, bytes } = await fixture(format);
      await page.locator("#song-file").setInputFiles({ name, mimeType: "application/octet-stream", buffer: bytes });
      await expect(page.locator("#bring-status")).toHaveText(`${name} is now a score.`);
    }
    await page.locator("#song-file").setInputFiles({ name: "broken.sng", mimeType: "application/octet-stream", buffer: Buffer.from("not a song") });
    await expect(page.locator("#bring-status")).toHaveText("SIDSource cannot read broken.sng as a GoatTracker file.");
    await expect(page.locator("#brought")).toBeHidden();
    await page.locator("#song-file").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("x") });
    await expect(page.locator("#bring-status")).toContainText("Choose a .sng");
  });

  test("a file the page does not read gets one sentence", async ({ page }) => {
    await page.goto("./");
    await page.locator("#song-file").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("x") });
    await expect(page.locator("#bring-status")).toHaveText(/^Choose a (\.\w+(, \.\w+)* or )?\.sid file\.$/);
  });
});

test.describe("the page stays with the file that was opened last", () => {
  /** A compiler that answers each request only when the test says so. */
  const HELD = `
    const held = [];
    self.onmessage = ({ data }) => {
      if (data.op === "import") self.postMessage({ id: data.id, ok: true, result: { source: "sidsource: 1.8 # " + data.name, losses: [] } });
      else held.push(data);
      self.postMessage({ id: 0, seen: data.op });
    };
    new BroadcastChannel("release").onmessage = () => {
      for (const { id } of held.splice(0)) self.postMessage({ id, ok: true, result: { bytes: new Uint8Array([1]), losses: [] } });
    };`;
  const stub = (page, body) => page.route("**/compiler.worker.js", (route) => route.fulfill({ contentType: "text/javascript", body }));
  const file = (name) => ({ name, mimeType: "application/octet-stream", buffer: Buffer.from("x") });

  test("an export that ends after another file was opened keeps the old name", async ({ page }) => {
    test.skip(!OPEN.length, "the page offers no converter");
    await stub(page, HELD);
    await page.goto("./");
    await page.locator("#song-file").setInputFiles(file("first.sng"));
    await expect(page.locator("#bring-status")).toHaveText("first.sng is now a score.");
    await page.locator('[data-export="goattracker"]').click();
    await page.locator("#song-file").setInputFiles(file("second.sng"));
    await expect(page.locator("#bring-status")).toHaveText("second.sng is now a score.");
    const download = page.waitForEvent("download");
    await page.evaluate(() => new BroadcastChannel("release").postMessage(1));
    expect((await download).suggestedFilename()).toBe("first.sng");
    await expect(page.locator("#bring-status")).toHaveText("second.sng is now a score.");
  });

  test("a compiler that does not answer is ended after a minute", async ({ page }) => {
    await page.clock.install();
    await stub(page, "self.onmessage = () => {};");
    await page.goto("./");
    await page.locator("#song-file").setInputFiles(file("stall.sid"));
    await expect(page.locator("#bring-status")).toHaveText("Reading stall.sid…");
    await page.clock.runFor(61_000);
    await expect(page.locator("#bring-status")).toHaveText("The compiler did not finish within 60 seconds.");
  });

  test("a file above the size limit is not read", async ({ page }) => {
    await page.goto("./");
    await page.locator("#song-file").evaluate((input) => {
      const files = new DataTransfer();
      files.items.add(new File([new Uint8Array(16 * 1024 * 1024 + 1)], "huge.sid"));
      input.files = files.files;
      input.dispatchEvent(new Event("change"));
    });
    await expect(page.locator("#bring-status")).toHaveText("huge.sid is larger than 16 MiB, the most this page opens.");
  });
});
