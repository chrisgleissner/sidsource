// Runs the packed `sidsource live` with its page in a real browser on this system: installs the package, clicks the start
// button, saves a note, a tempo and an instrument edit, and reads the command's report. The samples are counted as
// played by the AudioWorklet of the browser. Nobody listens: the sound itself is checked by the tests of the package.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

/** Shared CI machines are slow; the time is reported, and the bound only finds a change that is far off. */
const BOUND_MS = 1500;
const root = fileURLToPath(new URL("../", import.meta.url));
const work = mkdtempSync(join(tmpdir(), "sidsource-live-"));
const run = (command, cwd) => {
  const result = spawnSync(command, { cwd, shell: true, encoding: "utf8", timeout: 300_000 });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return result.stdout;
};
let browser, live;
try {
  const [packed] = JSON.parse(run(`npm pack --json --pack-destination "${work}"`, join(root, "sidsource")));
  const cwd = join(work, "project");
  mkdirSync(cwd);
  run(`npm install --no-audit --no-fund "${join(work, packed.filename)}"`, cwd);
  run("npx sidsource examples chiptune_drive -o .", cwd);
  const score = join(cwd, "chiptune_drive.yaml");
  const original = readFileSync(score, "utf8");
  live = spawn(process.execPath, [join(cwd, "node_modules/sidsource/bin/sidsource.js"), "live", score, "--browser", "--no-open", "--json"], { cwd, stdio: ["ignore", "pipe", "inherit"] });
  const events = [];
  let rest = "";
  live.stdout.setEncoding("utf8").on("data", (data) => {
    const lines = (rest + data).split("\n");
    rest = lines.pop();
    events.push(...lines.filter(Boolean).map((line) => JSON.parse(line)));
  });
  let taken = 0;
  const next = async (type) => {
    for (let i = 0; i < 1200; i++) {
      for (; taken < events.length; taken++) if (events[taken].type === type) return events[taken++];
      assert.equal(live.exitCode, null, "the command ended");
      await delay(50);
    }
    throw new Error(`no ${type} event: ${JSON.stringify(events)}`);
  };
  const { url } = await next("listening");
  browser = await chromium.launch({ channel: "chrome" });
  const page = await browser.newPage();
  await page.goto(url);
  await next("checked");
  await page.click("#start");
  const beat = async () => {
    const [bar, count] = (await page.innerText("#bar")).split(".").map(Number);
    return bar * 4 + count;
  };
  await page.waitForFunction(() => /\d/.test(document.querySelector("#bar").textContent));
  const first = await beat();
  await delay(6000);
  let last = await beat();
  assert.ok(last > first + 6, `the tune does not advance: beat ${first}, then ${last}`);
  for (const [name, edit] of Object.entries({
    note: (text) => text.replaceAll(/\bA(\d)\b/g, "B$1"),
    tempo: (text) => text.replace(/^tempo: .*$/m, "tempo: 130"),
    instrument: (text) => text.replaceAll("adsr: [0, ", "adsr: [4, "),
  })) {
    writeFileSync(score, edit(original));
    const event = await next("playing");
    await delay(1500);
    const now = await beat();
    assert.ok(now >= last && now < last + 20, `${name}: beat ${last}, then ${now}`);
    last = now;
    assert.ok(event.latencyMs < BOUND_MS, `${name}: ${event.latencyMs} ms`);
    console.log(`${process.platform}: ${name} edit left the browser's audio thread ${event.latencyMs} ms after the save was seen (compile ${event.buildMs} ms)`);
  }
  writeFileSync(score, original.replace(/^tempo: .*$/m, "tempo: fast"));
  const error = await next("error");
  assert.ok(error.line > 0 && error.keptPlaying);
  await page.waitForFunction(() => document.querySelector("#error").textContent.includes("chiptune_drive.yaml:"));
  const wrong = await beat();
  await delay(1500);
  assert.ok(await beat() > wrong, "the last valid version stopped");
} finally {
  await browser?.close();
  if (live && live.exitCode === null) {
    const ended = new Promise((done) => live.once("close", done));
    live.kill();
    await ended;
  }
  rmSync(work, { recursive: true, force: true, maxRetries: 5 });
}
