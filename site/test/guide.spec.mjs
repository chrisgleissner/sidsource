// The guide as a part of the page (site/dist/guide/): its play buttons, its links, and what it loads and when.
import { expect, test } from "@playwright/test";
import { existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const DIST = fileURLToPath(new URL("../dist/", import.meta.url));
const PAGES = readdirSync(`${DIST}guide`).filter((f) => f.endsWith(".html"));
const HEAVY = /(compiler\.worker|render\.worker|worklet)\.js|\/engine\//;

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
  const player = window.sidwavePlayer;
  return player.state === "playing" && (player.frame?.peak ?? 0) > 0.01 ? player.current.key : "";
})).toBe(key);

test("a listing plays and stops, and nothing of the engine is loaded before", async ({ page }) => {
  await page.goto("./guide/01-welcome.html", { waitUntil: "networkidle" });
  expect(requests.filter((url) => HEAVY.test(url))).toEqual([]);
  const button = page.getByRole("button", { name: "Play 01-four-notes.yaml" });
  await button.click();
  await sounding(page, "listing-1-1");
  expect(requests.filter((url) => HEAVY.test(url)).length).toBeGreaterThan(2);
  await expect(page.locator(".now")).toBeVisible();
  await page.getByRole("button", { name: "Stop 01-four-notes.yaml" }).click();
  expect(await page.evaluate(() => window.sidwavePlayer.state)).toBe("stopped");
  await expect(page.locator(".now")).toBeHidden();
  await expect(button).toHaveText("Play");
});

test("a second listing replaces the first, and the fixed stop stops it", async ({ page }) => {
  // The guide has one complete listing on a page, so the second one is made from the first.
  await page.route("**/guide/01-welcome.html", async (route) => {
    const response = await route.fetch();
    const html = await response.text();
    const figure = /<figure class="listing"[\s\S]*?<\/figure>/.exec(html)[0];
    const second = figure.replace('id="listing-1-1"', 'id="listing-1-2"').replaceAll("01-four-notes.yaml", "02-first-sound.yaml");
    await route.fulfill({ response, body: html.replace(figure, `${figure}\n${second}`) });
  });
  await page.goto("./guide/01-welcome.html");
  await page.getByRole("button", { name: "Play 01-four-notes.yaml" }).click();
  await sounding(page, "listing-1-1");
  await page.getByRole("button", { name: "Play 02-first-sound.yaml" }).click();
  await sounding(page, "listing-1-2");
  await expect(page.getByRole("button", { name: "Play 01-four-notes.yaml" })).toBeVisible();
  await expect(page.locator(".play.playing")).toHaveCount(1);
  await page.locator(".now button").click();
  expect(await page.evaluate(() => window.sidwavePlayer.state)).toBe("stopped");
  await expect(page.getByRole("button", { name: "Play 02-first-sound.yaml" })).toBeFocused();
});

test("a listing that cannot be loaded says so", async ({ page }) => {
  await page.route("**/scores/01-four-notes.yaml", (route) => route.fulfill({ status: 200, body: "not: [a score" }));
  await page.goto("./guide/01-welcome.html");
  await page.getByRole("button", { name: "Play 01-four-notes.yaml" }).click();
  await expect(page.locator(".play-status.error")).not.toBeEmpty();
  await expect(page.getByRole("button", { name: "Play 01-four-notes.yaml" })).toBeVisible();
});

test("a fragment has no button", async ({ page }) => {
  await page.goto("./guide/04-first-tune.html");
  await expect(page.locator('figure.listing[data-score="scores/04-melody.yaml"] button')).toHaveCount(1);
  const fragment = page.locator('figure.listing[data-score="scores/04-bass.yaml"]').first();
  await expect(fragment).toBeVisible();
  await expect(fragment.locator("button")).toHaveCount(0);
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
  for (const where of ["header nav", "#lesson-take", "footer"]) {
    await expect(page.locator(`${where} a[href^="guide/"]`).first(), where).toHaveText("User's Guide");
  }
  await expect(page.locator('a[href$=".pdf"]')).toHaveCount(existsSync(`${DIST}guide/sidwave-users-guide.pdf`) ? 1 : 0);
  await page.locator("header nav").getByRole("link", { name: "User's Guide" }).click();
  await expect(page).toHaveURL(/\/sidwave\/guide\/$/);
  await page.locator(".site-top .mark").click();
  await expect(page).toHaveURL(/\/sidwave\/$/);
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
