// The guide as a part of the page (site/dist/guide/): its play buttons, its links, and what it loads and when.
import { expect, test } from "@playwright/test";
import { existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { compileSidSourceBytes } from "../../sidsource/dist/sidSourceOps.js";
import { parseSidSource } from "../../sidsource/dist/sidsource.js";

const DIST = fileURLToPath(new URL("../dist/", import.meta.url));
const PAGES = readdirSync(`${DIST}guide`).filter((f) => f.endsWith(".html"));
const HEAVY = /(compiler\.worker|render\.worker|worklet)\.js|\/engine\//;
const SCORE = /\/scores\/[^/]+\.yaml$/;

let problems;
let requests;
test.beforeEach(({ page, context, baseURL }) => {
  problems = [];
  requests = [];
  page.on("console", (message) => message.type() === "error" && problems.push(message.text()));
  page.on("pageerror", (error) => problems.push(error.message));
  // The context, not the page: what the workers fetch counts too.
  context.on("request", (request) => {
    const url = request.url();
    requests.push(url);
    if (!url.startsWith(new URL(baseURL).origin) && !/^(blob|data):/.test(url)) problems.push(`request to ${url}`);
  });
});
test.afterEach(() => expect(problems).toEqual([]));

const sounding = (page, key) => expect.poll(() => page.evaluate(() => {
  const player = window.sidSourcePlayer;
  return player.state === "playing" && (player.frame?.peak ?? 0) > 0.01 ? player.current.key : "";
})).toBe(key);

test("a listing plays and stops, and nothing of the engine is loaded before", async ({ page }) => {
  await page.goto("./guide/01-welcome.html", { waitUntil: "networkidle" });
  expect(requests.filter((url) => HEAVY.test(url))).toEqual([]);
  expect(requests.filter((url) => SCORE.test(url))).toEqual([]);
  const button = page.getByRole("button", { name: "Play 01-four-notes.yaml" });
  await button.click();
  await sounding(page, "listing-1-1");
  expect(requests.filter((url) => HEAVY.test(url)).length).toBeGreaterThan(2);
  await expect(page.locator(".now")).toBeVisible();
  await page.getByRole("button", { name: "Stop 01-four-notes.yaml" }).click();
  expect(await page.evaluate(() => window.sidSourcePlayer.state)).toBe("stopped");
  await expect(page.locator(".now")).toBeHidden();
  await expect(button).toHaveText("Play");
});

test("a second listing replaces the first, and the fixed stop stops it", async ({ page }) => {
  await page.goto("./guide/04-first-tune.html");
  const melody = page.getByRole("button", { name: "Play 04-melody.yaml" });
  const bass = page.getByRole("button", { name: "Play the whole tune 04-bass.yaml" }).first();
  const bassId = await bass.evaluate((button) => button.closest("figure").id);
  await melody.click();
  await sounding(page, "listing-4-1");
  await bass.click();
  await sounding(page, bassId);
  expect(requests.filter((url) => SCORE.test(url)).map((url) => new URL(url).pathname.split("/").at(-1)))
    .toEqual(["04-melody.yaml", "04-bass.yaml"]);
  await expect(melody).toBeVisible();
  await expect(page.locator(".play.playing")).toHaveCount(1);
  await page.locator(".now button").click();
  expect(await page.evaluate(() => window.sidSourcePlayer.state)).toBe("stopped");
  await expect(bass).toBeFocused();
  await expect(bass).toHaveText("Play the whole tune");
});

test("a listing that cannot be loaded says so", async ({ page }) => {
  await page.route("**/scores/01-four-notes.yaml", (route) => route.fulfill({ status: 200, body: "not: [a score" }));
  await page.goto("./guide/01-welcome.html");
  await page.getByRole("button", { name: "Play 01-four-notes.yaml" }).click();
  await expect(page.locator(".play-status.error")).not.toBeEmpty();
  await expect(page.getByRole("button", { name: "Play 01-four-notes.yaml" })).toBeVisible();
});

test("every playable listing links to a complete compilable score", async ({ page, request }) => {
  const checked = new Set();
  let playable = 0;
  for (const file of PAGES) {
    await page.goto(`./guide/${file}`);
    const buttons = await page.locator("figure.listing button.play").evaluateAll((nodes) => nodes.map((button) => ({
      score: button.closest("figure").dataset.score,
      label: button.textContent,
    })));
    playable += buttons.length;
    for (const { score, label } of buttons) {
      expect(score).toMatch(/^scores\/[\w.-]+\.yaml$/);
      expect(["Play", "Play the whole tune"]).toContain(label);
      if (checked.has(score)) continue;
      const response = await request.get(`./guide/${score}`);
      expect(response.ok(), score).toBe(true);
      const doc = parseSidSource(await response.text());
      for (const format of ["prg", "sid"]) expect(compileSidSourceBytes(doc, { format }).bytes.length, score).toBeGreaterThan(0);
      checked.add(score);
    }
  }
  expect(playable).toBeGreaterThanOrEqual(40);
});

test("each guide page loads at most 300 KB before playback", async ({ browser, baseURL }) => {
  let largest = { file: "", bytes: 0 };
  for (const file of PAGES) {
    const context = await browser.newContext({ baseURL });
    try {
      const page = await context.newPage();
      const responses = [];
      context.on("response", (response) => responses.push(response));
      await page.goto(`./guide/${file}`, { waitUntil: "networkidle" });
      await page.evaluate(() => document.fonts.ready.then(() => {}));
      const sizes = await Promise.all(responses.map(async (response) => {
        const url = new URL(response.url());
        expect(url.pathname, file).not.toMatch(HEAVY);
        expect(url.pathname, file).not.toMatch(SCORE);
        expect(response.ok(), url.pathname).toBe(true);
        if (response.request().resourceType() === "font") expect(url.pathname).toMatch(/\.woff2$/);
        return (await response.body()).length;
      }));
      const bytes = sizes.reduce((sum, size) => sum + size, 0);
      expect(bytes, file).toBeLessThanOrEqual(300_000);
      if (bytes > largest.bytes) largest = { file, bytes };
    } finally {
      await context.close();
    }
  }
  console.log(`Largest initial guide page: ${largest.file} (${largest.bytes} bytes)`);
});

test("the guide reads without JavaScript and shows no dead button", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
  const page = await context.newPage();
  await page.goto("./guide/04-first-tune.html");
  await expect(page.locator("figure.listing pre").first()).toBeVisible();
  await expect(page.locator("button")).toHaveCount(0);
  await context.close();
});

test("page and guide link to each other", async ({ page }) => {
  await page.goto("./");
  for (const where of ["header nav", "footer"]) {
    await expect(page.locator(where).getByRole("link", { name: "User's Guide", exact: true })).toHaveAttribute("href", "guide/");
  }
  await expect(page.locator('#lesson-take a[href="guide/04-first-tune.html"]')).toHaveText("First tune guide");
  await expect(page.locator('a[href$=".pdf"]')).toHaveCount(existsSync(`${DIST}guide/sidsource-users-guide.pdf`) ? 1 : 0);
  await page.locator("header nav").getByRole("link", { name: "User's Guide" }).click();
  await expect(page).toHaveURL(/\/sidsource\/guide\/$/);
  await page.locator(".site-top .mark").click();
  await expect(page).toHaveURL(/\/sidsource\/$/);
});

test("every link of the page and the guide is relative or external, and the internal ones resolve", async ({ page, request, baseURL }) => {
  const documents = new Map(); // url → { ids, links }
  for (const path of ["./", ...PAGES.map((f) => `./guide/${f}`)]) {
    await page.goto(path);
    const found = await page.evaluate(() => ({
      url: location.href.split("#")[0],
      ids: [...document.querySelectorAll("[id]")].map((node) => node.id),
      links: [...document.querySelectorAll("a[href], link[href], img[src], script[src]")]
        .map((node) => ({ written: node.getAttribute("href") ?? node.getAttribute("src"), url: node.href || node.src })),
    }));
    documents.set(found.url.replace(/index\.html$/, ""), found);
  }
  const root = new URL(baseURL);
  const files = new Set();
  const broken = [];
  for (const [from, { links }] of documents) {
    for (const { written, url } of links) {
      const target = new URL(url);
      if (target.origin !== root.origin) continue;
      if (written.startsWith("/") || !target.pathname.startsWith(root.pathname)) broken.push(`${from}: ${written}`);
      const [file, id] = url.split("#");
      files.add(file);
      const known = documents.get(file.replace(/index\.html$/, ""));
      if (id && known && !known.ids.includes(decodeURIComponent(id))) broken.push(`${from}: ${written}`);
    }
  }
  for (const file of files) if (!(await request.head(file)).ok()) broken.push(file);
  expect(broken).toEqual([]);
});

test("no page of the guide scrolls sideways on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  for (const file of PAGES) {
    await page.goto(`./guide/${file}`);
    const excess = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(excess, file).toBeLessThanOrEqual(0);
  }
});

test("a press on a link to another page does not start to load the engine", async ({ page }) => {
  await page.goto("./");
  const link = page.locator("header nav").getByRole("link", { name: "User's Guide" });
  // The press without the release: the page stays, so what it starts can be seen.
  await link.dispatchEvent("pointerdown");
  await page.waitForTimeout(500);
  expect(requests.filter((url) => HEAVY.test(url) || url.endsWith("songs/hero.sid"))).toEqual([]);
});
