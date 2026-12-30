import { OPEN } from "../offered.mjs";
import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { SIDSOURCE_LATEST_VERSION, parseSidSource } from "../../sidsource/dist/sidsource.js";
import { compileSidSourceToPrg, compileSidSourceToSid } from "../../sidsource/dist/sidSourceCompiler.js";
import { parseSidFile } from "../../sidsource/dist/sidFile.js";
import { LESSONS } from "../src/lessons.js";
import { HEADLINE } from "../songs.mjs";

let problems;
test.beforeEach(({ page, baseURL }) => {
  problems = [];
  page.on("console", (message) => message.type() === "error" && problems.push(message.text()));
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("request", (request) => {
    const url = request.url();
    if (!url.startsWith(new URL(baseURL).origin) && !/^(blob|data):/.test(url)) problems.push(`request to ${url}`);
  });
});
test.afterEach(() => expect(problems).toEqual([]));

const state = (page) => page.evaluate(() => {
  const player = window.sidSourcePlayer;
  return { state: player.state, key: player.current?.key, peak: player.frame?.peak ?? 0 };
});
const sounding = (page, key) => expect.poll(async () => {
  const now = await state(page);
  return now.key === key && now.state === "playing" && now.peak > 0.01;
}).toBe(true);

/** How often voice 1 crosses its mean in the reported window: a measure of its pitch. */
const crossings = (page) => page.evaluate(() => {
  const samples = window.sidSourcePlayer.frame?.voices[0];
  if (!samples) return 0;
  const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
  return samples.reduce((n, s, i) => n + (i && (samples[i - 1] <= mean) !== (s <= mean) ? 1 : 0), 0);
});

test("every score of the tutorial compiles", () => {
  for (const { title, score } of LESSONS) {
    const doc = parseSidSource(score);
    const { prg } = compileSidSourceToPrg(doc);
    expect(compileSidSourceToSid(doc, prg).sid.length, title).toBeGreaterThan(prg.length);
  }
});

test("every score on the page declares the latest language version", async ({ page, request }) => {
  const header = `sidsource: ${SIDSOURCE_LATEST_VERSION}\n`;
  await page.goto("./");
  expect(await page.locator("#score").inputValue()).toContain(header);
  const built = await (await request.get("score.json")).json();
  for (const { source } of built.steps) expect(source.startsWith(header)).toBe(true);
  const scores = await page.locator('a[href$=".yaml"]').evaluateAll((links) => links.map((a) => a.href));
  expect(scores.length).toBeGreaterThan(10);
  for (const url of scores) expect(await (await request.get(url)).text(), url).toMatch(new RegExp(`^${header}`, "m"));
});

test("plays a tune with three different voice traces", async ({ page }) => {
  await page.goto("./");
  await page.getByRole("button", { name: "Play “Neon Run”" }).click();
  await sounding(page, "hero");
  await expect(page.locator("#stage")).toHaveClass(/on/);
  await expect.poll(() => page.evaluate(() => {
    const voices = window.sidSourcePlayer.frame?.voices ?? [];
    const differs = (a, b) => a.some((sample, i) => Math.abs(sample - b[i]) > 0.01);
    return voices.length === 3 && differs(voices[0], voices[1]) && differs(voices[1], voices[2]);
  })).toBe(true);
  await expect(page.locator(".row li.lit").first()).toBeVisible();
});

test("the first view and every first command play the headline song", async ({ page }) => {
  const title = parseSidSource(readFileSync(new URL(`../../sidsource/data/sound/examples/${HEADLINE.name}.yaml`, import.meta.url), "utf8")).song.title;
  await page.goto("./");
  await expect(page.locator("#hero-play")).toHaveText(`Play “${title}”`);
  await expect(page.locator("#hero-play")).toHaveAttribute("data-song", HEADLINE.name);
  for (const path of ["README.md", "sidsource/README.md", "guide/src/02-setting-up.md", "site/src/index.html"]) {
    const text = readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
    const paths = [...text.matchAll(/<!-- first-path -->([\s\S]*?)<!-- \/first-path -->/g)].map((m) => m[1]).join("");
    const named = [...paths.matchAll(/npx sidsource (?:examples|play|watch|live|compile) ([\w-]+)/g)].map((m) => m[1]);
    expect(named, path).toEqual([HEADLINE.name, HEADLINE.name, HEADLINE.name, HEADLINE.name]);
  }
});

// What reaches the audio output and what the first view draws, on the clock of the output device: see probe.js.
test.describe("sound and picture", () => {
  const probe = fileURLToPath(new URL("probe.js", import.meta.url));

  test("the tune is ready at the click once the pointer has moved", async ({ page }) => {
    await page.addInitScript({ path: probe });
    await page.goto("./");
    await page.waitForLoadState("load");
    await page.mouse.move(100, 100);
    await page.mouse.move(300, 300, { steps: 4 });
    // The engine is loaded and the start of the tune rendered: how long that takes depends on the machine.
    await expect.poll(() => page.evaluate(() => window.sidSourcePlayer.warmed)).toBe(true);
    await page.locator("#hero-play").click();
    await expect.poll(() => page.evaluate(() => window.__probe.frames.filter((f) => f.moving).length)).toBeGreaterThan(5);
    const { sound, trace } = await page.evaluate(() => window.__probe.report());
    expect(sound).toBeLessThan(1000);
    expect(trace).toBeLessThan(1000);
  });

  test("the picture shows what is heard, 200 ms after it is written", async ({ page, browserName }) => {
    test.skip(browserName === "webkit", "WebKit on Linux gives the output timestamp on another clock: there is nothing to compare with");
    await page.addInitScript("window.__latency = 0.2");
    await page.addInitScript({ path: probe });
    await page.goto("./");
    await page.locator("#hero-play").click();
    await expect.poll(() => page.evaluate(() => window.sidSourcePlayer.seconds), { timeout: 60_000 }).toBeGreaterThan(3);
    const { ahead, aheadLow, aheadHigh } = await page.evaluate(() => window.__probe.report());
    expect(Math.abs(ahead)).toBeLessThan(40);
    expect(aheadLow).toBeGreaterThan(-120);
    expect(aheadHigh).toBeLessThan(120);
  });
});

test("an edited score sounds different", async ({ page }) => {
  await page.goto("./");
  await page.locator("#lesson-play").click();
  await sounding(page, "lesson-0");
  await expect.poll(() => crossings(page)).toBeGreaterThan(0);
  await page.waitForTimeout(500);
  const before = await crossings(page);
  const score = page.locator("#score");
  await score.fill((await score.inputValue()).replace('"C4"', '"C6"'));
  // Two octaves up is four times the frequency.
  await expect.poll(() => crossings(page)).toBeGreaterThan(before * 2);
});

test("a mistake is explained and can be undone", async ({ page }) => {
  await page.goto("./");
  const score = page.locator("#score");
  await score.fill((await score.inputValue()).replace('"C4"', '"H9"'));
  await expect(page.locator("#status")).toContainText("The compiler stopped");
  await page.getByRole("button", { name: "Undo my changes" }).click();
  await expect(page.locator("#status")).toContainText("Compiled");
});

test("downloads a PRG and a SID of the edited score", async ({ page }) => {
  await page.goto("./");
  await page.getByRole("button", { name: "Take it home" }).click();
  const files = {};
  for (const format of ["prg", "sid"]) {
    const download = page.waitForEvent("download");
    await page.locator(`#take-${format}`).click();
    files[format] = new Uint8Array(readFileSync(await (await download).path()));
  }
  expect([...files.prg.slice(0, 2)]).toEqual([0x01, 0x08]);
  const sid = parseSidFile(files.sid);
  expect(sid.magic).toBe("PSID");
  expect(sid.name).toBe("My first tune");
});

test("downloads the edited score as YAML", async ({ page }) => {
  await page.goto("./");
  const saved = async (button, name, text) => {
    const download = page.waitForEvent("download");
    await page.locator(button).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe(name);
    expect(readFileSync(await file.path(), "utf8")).toBe(text);
  };
  await page.locator("#the-score").scrollIntoViewIfNeeded();
  const whole = page.locator("#song-score");
  await expect(whole).toHaveValue(/^sidsource: /m);
  const edited = `${await whole.inputValue()}# my change\n`;
  await whole.fill(edited);
  await saved("#score-yaml", `${HEADLINE.name}.yaml`, edited);

  await page.getByRole("button", { name: "Take it home" }).click();
  const lesson = page.locator("#score");
  const mine = `${await lesson.inputValue()}# my change\n`;
  await lesson.fill(mine);
  await saved("#take-yaml", "tune.yaml", mine);
});

test("the note and the chord sound", async ({ page }) => {
  await page.goto("./");
  await page.locator("#note-play").click();
  await sounding(page, "note");
  await page.locator("#chord-play").click();
  await sounding(page, "chord");
  await expect(page.locator(".notes span.lit")).toHaveCount(1);
});

test("every song has its files and its picture", async ({ page, request }) => {
  await page.goto("./");
  const links = await page.locator(".songs a").evaluateAll((all) => all.map((a) => a.getAttribute("href")));
  expect(links.length).toBeGreaterThan(30);
  const pictures = await page.locator(".songs img").evaluateAll((all) => all.map((img) => img.getAttribute("src")));
  for (const path of [...links, ...pictures]) expect((await request.get(path)).status(), path).toBe(200);
});

test("reads a SID file of the visitor and plays it", async ({ page }) => {
  await page.goto("./");
  await page.locator("#song-file").setInputFiles(new URL("../dist/songs/fuer_elise.sid", import.meta.url).pathname);
  await expect(page.locator("#sid-fields")).toContainText("Für Elise");
  await page.locator("#sid-play").click();
  await sounding(page, "own");
});

test("fits a width of 360 pixels", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("./");
  await page.locator("#hero-play").click();
  await sounding(page, "hero");
  await page.evaluate(() => document.querySelectorAll("details").forEach((d) => { d.open = true; }));
  await page.getByRole("button", { name: "Take it home" }).click();
  if (OPEN.length) {
    await page.locator("#example").click();
    await expect(page.locator("#brought")).toBeVisible();
  }
  await page.locator('[data-step="5"]').click();
  await expect(page.locator("#song-score")).toHaveValue(/filtertable/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test("works with the keyboard alone", async ({ page, browserName }) => {
  await page.goto("./");
  // Safari moves between links only with Alt+Tab; buttons take Tab in every engine here.
  const tabTo = async (selector) => {
    for (let i = 0; i < 80; i++) {
      await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
      if (await page.evaluate((s) => document.activeElement?.matches(s), selector)) return;
    }
    throw new Error(`${selector} cannot be reached with Tab`);
  };
  await tabTo("#hero-play");
  await page.keyboard.press("Enter");
  await sounding(page, "hero");
  await tabTo('.scope[data-voice="1"]');
  await page.keyboard.press("Space");
  await expect(page.locator('.scope[data-voice="1"]')).toHaveAttribute("aria-pressed", "true");
  await tabTo('[data-step="1"]');
  await page.keyboard.press("Enter");
  await sounding(page, "build");
  await tabTo("#lesson-play");
  await page.keyboard.press("Enter");
  await sounding(page, "lesson-0");
});

test("with reduced motion the first view is a still picture", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("./");
  await page.waitForLoadState("load");
  const teaser = page.locator("#teaser");
  await expect(teaser).toHaveAttribute("poster", /hero-(wide|narrow)\.jpg/);
  expect(await teaser.getAttribute("src")).toBeNull();
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });
  test("the text and the downloads are there", async ({ page }) => {
    await page.goto("./");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("three voices");
    await expect(page.locator(".songs a").first()).toBeVisible();
    await expect(page.locator("#teaser")).toHaveAttribute("poster", "assets/hero-wide.jpg");
  });
});

// Words a visitor reads: code, register values and the options of a list are not counted.
test("the front page stays short and links to the longer guide", async ({ page }) => {
  await page.goto("./");
  await expect(page.locator("#faq details")).toHaveCount(9);
  await expect(page.locator("#tips h3")).toHaveCount(8);
  await expect(page.locator("#tips a")).toHaveAttribute("href", "guide/17-trouble.html");
  await expect(page.locator('#bring a[href="guide/03-from-your-tracker.html"]')).toBeVisible();
  await expect(page.locator(".hero .actions a")).toHaveText(["See the score", "Write your first tune"]);
  await expect(page.locator("main > section")).toHaveCount(12);
  expect(await page.locator("main > section").evaluateAll((all) => all.map((s) => s.id || "hero")))
    .toEqual(["hero", "uses", "the-score", "bring", "songs", "one-note", "chord", "first-tune", "start", "faq", "tips", "credits"]);
  await expect(page.locator("#step-tabs li")).toHaveCount(3);
  expect(await page.locator("#credits").evaluate((node) => node.innerText.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length)).toBeLessThanOrEqual(90);
  const words = await page.evaluate(() => {
    for (const node of document.querySelectorAll(".editor, #faq, #tips, #credits, pre, code, select, .live-values")) node.hidden = true;
    for (const node of document.querySelectorAll("#songs details, #one-note details")) node.open = true;
    document.querySelector("#songs").style.contentVisibility = "visible";
    return document.body.innerText.match(/[\p{L}\p{N}]+(?:[’'-][\p{L}\p{N}]+)*/gu)?.length ?? 0;
  });
  expect(words).toBeLessThanOrEqual(560);
});
