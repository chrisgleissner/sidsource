// Time from a save to changed sound, measured at the end of the chain: `sidsource live` plays into a PulseAudio null sink
// of its own, whose monitor is recorded. The recording is compared with the sound of the unedited score, so the first
// sample that differs is the first sound of the edit. Linux only. Usage, after `npm run build`:
//   node scripts/measure-live.mjs [paplay|browser] [rounds] [seconds before the save]
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { loadavg, tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const { playLive } = await import("../sidsource/dist/play/index.js");
const [route = "paplay", rounds = "3", wait = "8"] = process.argv.slice(2);
const RATE = 44_100;
const source = join(root, "sidsource/data/sound/examples/chiptune_drive.yaml");
const EDITS = {
  note: (text) => text.replaceAll(/\bA(\d)\b/g, "B$1"),
  tempo: (text) => text.replace(/^tempo: .*$/m, "tempo: 130"),
  instrument: (text) => text.replaceAll(/adsr: \[0, /g, "adsr: [4, "),
};
const work = mkdtempSync(join(tmpdir(), "sidsource-measure-"));
const score = join(work, "song.yaml");
copyFileSync(source, score);
const original = readFileSync(source, "utf8");
for (const [name, edit] of Object.entries(EDITS)) if (edit(original) === original) throw new Error(`the ${name} edit changes nothing`);

/** The sound of the unedited score, as fast as it renders. */
async function reference(seconds) {
  const parts = [];
  let length = 0;
  const stop = new AbortController();
  await playLive({ file: score, output: {
    detail: "reference", sampleRate: RATE, deviceDelay: 0, underruns: 0, failed: new Promise(() => {}), pending: () => 0,
    write(samples) { parts.push(samples); length += samples.length; if (length > seconds * RATE) stop.abort(); }, async close() {},
  }, signal: stop.signal, onEvent() {} });
  const out = new Int16Array(length);
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

const sink = `sidsource_measure_${process.pid}`;
const loaded = spawnSync("pactl", ["load-module", "module-null-sink", `sink_name=${sink}`, `rate=${RATE}`, "channels=2", "format=s16le"], { encoding: "utf8" });
if (loaded.status !== 0) throw new Error(loaded.stderr);
let browser;
try {
  const expected = await reference(30);
  if (route === "browser") {
    const { chromium } = await import("@playwright/test");
    browser = await chromium.launch({ channel: "chrome", env: { ...process.env, PULSE_SINK: sink }, args: ["--autoplay-policy=no-user-gesture-required"], ignoreDefaultArgs: ["--mute-audio"] });
  }
  for (const [name, edit] of Object.entries(EDITS)) for (let round = 0; round < Number(rounds); round++) {
    writeFileSync(score, original);
    const recorder = spawn("parec", ["-d", `${sink}.monitor`, "--raw", "--format=s16le", `--rate=${RATE}`, "--channels=1", "--latency-msec=5"], { stdio: ["ignore", "pipe", "ignore"] });
    const chunks = [];
    recorder.stdout.on("data", (data) => chunks.push({ at: performance.now(), data }));
    const live = spawn(process.execPath, [join(root, "sidsource/bin/sidsource.js"), "live", score, "--json", ...(route === "browser" ? ["--browser", "--no-open"] : ["--player", "paplay"])],
      { env: { ...process.env, PULSE_SINK: sink }, stdio: ["ignore", "pipe", "inherit"] });
    const events = [];
    let rest = "";
    live.stdout.setEncoding("utf8").on("data", (data) => {
      const lines = (rest + data).split("\n");
      rest = lines.pop();
      events.push(...lines.filter(Boolean).map((line) => JSON.parse(line)));
    });
    let page;
    if (browser) {
      while (!events.length) await delay(20);
      page = await browser.newPage();
      await page.goto(events[0].url);
      await page.click("#start");
    }
    await delay(Number(wait) * 1000 + Math.random() * 1000);
    const saved = performance.now();
    writeFileSync(score, edit(original));
    await delay(1500);
    recorder.kill();
    live.kill("SIGINT");
    await new Promise((done) => live.once("close", done));
    await page?.close();
    // Joins the recording and remembers when each part of it arrived.
    const bytes = Buffer.concat(chunks.map((chunk) => chunk.data));
    const heard = new Int16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + (bytes.length & ~1)));
    const timeOf = (index) => {
      let end = 0;
      for (const chunk of chunks) { end += chunk.data.length / 2; if (index < end) return chunk.at; }
      return NaN;
    };
    let mark = 0;
    while (timeOf(mark) < saved - 400) mark += 200;
    // Where in the reference is the sound of 0.4 s before the save?
    let best = Infinity, offset = 0;
    for (let at = 0; at + 4000 < expected.length; at++) {
      let error = 0;
      for (let i = 0; i < 4000 && error < best; i += 7) error += Math.abs(expected[at + i] - heard[mark + i]);
      if (error < best) { best = error; offset = at; }
    }
    // The writes of two compiles of the same music can be a fraction of a millisecond apart, so one sample proves nothing:
    // the change is where the mean difference of 3 ms exceeds that of the 300 ms before the save five times.
    const block = 128;
    const difference = (from) => {
      let sum = 0;
      for (let i = from; i < from + block; i++) sum += Math.abs(heard[i] - expected[offset + i - mark]);
      return sum / block;
    };
    let usual = 100, first = mark;
    for (; timeOf(first + block) < saved - 50; first += block) usual = Math.max(usual, difference(first));
    while (first + block < heard.length && difference(first) < 5 * usual) first += block;
    if (events.some((event) => event.type === "error")) throw new Error(JSON.stringify(events.find((event) => event.type === "error")));
    const said = events.filter((event) => event.type === "playing").at(-1);
    console.log(JSON.stringify({ route, edit: name, heardMs: Math.round(timeOf(first) - saved), commandSaysMs: said?.latencyMs, buildMs: said?.buildMs, underruns: events.at(-1)?.result?.underruns, usualDifference: Math.round(usual), load: Math.round(loadavg()[0]) }));
  }
} finally {
  await browser?.close();
  spawnSync("pactl", ["unload-module", loaded.stdout.trim()]);
  rmSync(work, { recursive: true, force: true });
}
