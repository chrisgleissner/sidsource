import test from "#test/runner";
import assert from "#test/assert";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createLibsidplayfpEngine } from "../src/engine/libsidplayfp.ts";
import { Cpu6502 } from "../src/sidSourceEmulator.ts";
import { listSidSourceExamples, readExampleScore } from "../src/sidSourceOps.ts";
import { parseSidSource } from "../src/sidsource.ts";
import { runLiveCli } from "../src/cliLive.ts";
import { playLive } from "../src/play/live/live.ts";
import { openPageOutput } from "../src/play/live/page.ts";
import { SidPump, loadEngine, registerChanges, slotCode } from "../src/play/live/pump.ts";
import { PlayerTrace } from "../src/play/live/trace.ts";
import { VersionLog, barMap, callAt, positionAt } from "../src/play/live/version.ts";
import { buildPlayTune } from "../src/play/source.ts";
import { eventQueue, sandbox, sleep, within } from "./helpers/playKit.mjs";

const RATE = 44_100;
/** Generous, because CI machines are slow and the tests run in parallel; the measured time is about 0.2 s. */
const LATENCY_BOUND_MS = 1500;
const scoreOf = (tempo, notes = "[C4, E4, G4, E4]") => [
  "sidsource: 1.7", "title: Live", `tempo: ${tempo}`,
  "voices:", "  - id: 1", "    patterns:", `      A: { groove: ${notes}, length: 1 }`,
  "sections:", ...["a", "b", "c", "d"].map((name) => `  ${name}: { bars: 4, layers: { v1: A } }`),
  "timeline: [a, b, c, d]", "",
].join("\n");
const tuneOf = (text, options = {}) => buildPlayTune({ kind: "score", format: "sidsource", doc: parseSidSource(text), notes: [] }, { target: "local", loop: true, ...options });
const mapOf = (tune) => barMap(tune.score.doc, tune.score.bars, tune.loop);

/** An output that plays at the speed of the clock and keeps what it was given. */
function clockOutput(speed = 1) {
  let begun = 0;
  const parts = [];
  const output = {
    detail: "a test output", sampleRate: RATE, deviceDelay: 0, underruns: 0, failed: new Promise(() => {}), parts, written: 0,
    pending: () => (begun ? Math.max(0, output.written - (performance.now() - begun) / 1000 * RATE * speed) : 0),
    write(samples) { begun ||= performance.now(); parts.push(samples); output.written += samples.length; },
    async close() {},
  };
  return output;
}

async function living(text, options, body) {
  const box = sandbox("sidsource-live-test-");
  const file = box.write("song.yaml", text);
  const events = eventQueue();
  const stop = new AbortController();
  const output = clockOutput();
  const done = playLive({ file, cwd: box.dir, output, signal: stop.signal, onEvent: (event) => events.push(event), ...options });
  done.catch(() => {});
  const next = (type) => events.next((event) => event.type === type, `a ${type} event`);
  try {
    await body({ box, file, output, next, save: (content) => fs.writeFileSync(file, content) });
  } finally {
    stop.abort();
    await within(done.catch(() => {}), "the end of live");
    box.done();
  }
  return done;
}

const loud = (parts) => parts.some((part) => part.some((sample, i) => i > 0 && Math.abs(sample - part[i - 1]) > 4));

test("the code of a slot makes the same writes at the same distances", () => {
  const trace = new PlayerTrace(tuneOf(readExampleScore("chiptune_drive")).sid, "PAL");
  const log = trace.log(200);
  let writes = 0;
  for (let call = 0; call < 200; call++) {
    const events = log.events.subarray(log.starts[call], log.starts[call + 1]);
    if (!events.length) continue;
    const mem = new Uint8Array(0x10000);
    mem.set(slotCode(events), 0x2000);
    const made = [];
    const cpu = new Cpu6502(mem, { write: (address, value) => made.push(cpu.cycles, address * 256 + value) });
    cpu.pc = 0x2000;
    while (cpu.pc !== 0x1040) cpu.step();
    assert.deepEqual(made.filter((_, i) => i % 2), [...events].filter((_, i) => i % 2));
    for (let i = 2; i < events.length; i += 2) {
      writes++;
      const wanted = events[i] - events[0], got = made[i] - made[0];
      assert.ok(Math.abs(got - wanted) <= 6, `call ${call}: write ${i / 2} after ${got} cycles, not ${wanted}`);
    }
  }
  assert.ok(writes > 1000);
});

test("a tempo change keeps the bar and the beat", () => {
  const slow = mapOf(tuneOf(scoreOf(100))), fast = mapOf(tuneOf(scoreOf(160)));
  for (const position of [{ bar: 1, beat: 0 }, { bar: 7, beat: 2.5 }, { bar: 16, beat: 3.9 }]) {
    const [a, b] = [slow, fast].map((map) => callAt(map, position));
    assert.ok(position.bar === 1 || a > b * 1.4);
    for (const [map, call] of [[slow, a], [fast, b]]) {
      const back = positionAt(map, call);
      assert.equal(back.bar, position.bar);
      assert.ok(Math.abs(back.beat - position.beat) < 0.06, `${back.beat}`);
    }
  }
  assert.equal(callAt(slow, { bar: 17, beat: 0 }), undefined);
  // The second pass counts the bars again.
  assert.equal(positionAt(slow, slow.calls + callAt(slow, { bar: 3, beat: 1 })).bar, 3);
});

test("a part starts at the section of its bar and has the calls of the whole score", () => {
  const text = readExampleScore("chiptune_drive");
  const whole = tuneOf(text), part = tuneOf(text, { fromBar: 27, sections: 2 });
  assert.equal(part.score.bars[0], 25);
  assert.equal(part.loop, false);
  const at = { bar: 27, beat: 1 };
  const states = [whole, part].map((tune) => {
    const trace = new PlayerTrace(tune.sid, "PAL");
    trace.skipTo(callAt(mapOf(tune), at));
    return new Map([...trace.log(40).events].filter((_, i) => i % 2).map((entry) => [entry >>> 8, entry & 0xff]));
  });
  let same = 0;
  for (const [address, value] of states[0]) if (states[1].get(address) === value) same++;
  assert.ok(same >= states[0].size * 0.7, `${same} of ${states[0].size}`);
});

test("registers that both versions hold are not written, and a control register is the last of its voice", () => {
  const from = new Map([[0xd400, 1], [0xd404, 0x41], [0xd406, 0xf0], [0xd418, 15]]);
  assert.deepEqual(registerChanges(from, new Map(from)), []);
  const changes = registerChanges(from, new Map([[0xd400, 2], [0xd404, 0x21], [0xd406, 0xa0], [0xd418, 15]]));
  assert.deepEqual(changes.filter((_, i) => i % 2).map((entry) => entry >>> 8), [0xd400, 0xd406, 0xd404]);
});

for (const name of ["arp_ballad", "title_fanfare"]) test(`the endless engine sounds like the SID file: ${name}`, async () => {
  const tune = tuneOf(readExampleScore(name));
  const pump = new SidPump(await loadEngine("sidlite"), { sid: tune.sid, clock: tune.clock, sampleRate: RATE });
  try {
    const trace = new PlayerTrace(tune.sid, tune.clock);
    const log = new VersionLog(0, trace.state());
    let turn = registerChanges(pump.registers, log.registers);
    log.add(trace.log(1200));
    const mine = [];
    while (mine.length < 5 * RATE) mine.push(...pump.render(0.05, () => { const events = [...turn, ...log.next()]; turn = []; return events; }));
    const { samples } = await createLibsidplayfpEngine({ emulation: "sidlite" }).render({ sid: tune.sid, seconds: 5 });
    const shape = (pcm) => Array.from({ length: 480 }, (_, block) => {
      let sum = 0;
      for (let i = block * 441 + 1; i < (block + 1) * 441; i++) sum += Math.abs(pcm[i] - pcm[i - 1]);
      return sum;
    });
    const a = shape(mine), b = shape(samples);
    let best = -1;
    for (let shift = -8; shift <= 8; shift++) {
      const pairs = b.flatMap((y, i) => (i > 20 && i < 460 ? [[a[i + shift], y]] : []));
      const mean = (k) => pairs.reduce((sum, pair) => sum + pair[k], 0) / pairs.length;
      const [ma, mb] = [mean(0), mean(1)];
      let ab = 0, aa = 0, bb = 0;
      for (const [x, y] of pairs) { ab += (x - ma) * (y - mb); aa += (x - ma) ** 2; bb += (y - mb) ** 2; }
      best = Math.max(best, ab / Math.sqrt(aa * bb));
    }
    assert.ok(best > 0.9, `correlation ${best}`);
  } finally {
    pump.dispose();
  }
});

test("every example with sections can be played, in part and whole, and both make the same sound", async () => {
  const engine = await loadEngine("sidlite");
  for (const { name } of listSidSourceExamples()) {
    const doc = parseSidSource(readExampleScore(name));
    if (doc.songs || doc.timeline.length < 3) continue;
    const bar = Math.ceil(doc.song.length_bars / 2);
    const tunes = [{}, { fromBar: bar, sections: 2 }].map((part) => buildPlayTune({ kind: "score", format: "sidsource", doc, notes: [] }, { target: "local", loop: true, noSamples: true, ...part }));
    assert.equal(tunes[0].notes.some((note) => /digi samples are not heard/.test(note)), doc.samples !== undefined, name);
    const states = tunes.map((tune) => {
      const trace = new PlayerTrace(tune.sid, tune.clock);
      trace.skipTo(callAt(mapOf(tune), { bar, beat: 1 }));
      const log = new VersionLog(trace.call, trace.state());
      const calls = trace.log(100);
      log.add(calls);
      const touched = new Set([...calls.events].filter((_, i) => i % 2).map((entry) => entry >>> 8));
      const pump = new SidPump(engine, { sid: tune.sid, clock: tune.clock, sampleRate: RATE });
      try {
        let turn = registerChanges(pump.registers, log.registers);
        const parts = Array.from({ length: 4 }, () => pump.render(0.05, () => { const events = [...turn, ...log.next()]; turn = []; return events; }));
        assert.ok(loud(parts), `${name} is silent`);
      } finally {
        pump.dispose();
      }
      return new Map([...log.registers].filter(([address]) => touched.has(address)));
    });
    // The part does not write the registers of voices that are silent in it, and starts without the state of earlier sections.
    const shared = [...states[1]].filter(([address]) => states[0].has(address));
    const same = shared.filter(([address, value]) => states[0].get(address) === value).length;
    assert.ok(same >= shared.length * 0.7, `${name}: ${same} of ${shared.length} registers`);
  }
});

test("a save is heard quickly at the same bar and beat, and the sound never stops", async () => {
  const summary = await living(readExampleScore("chiptune_drive"), {}, async ({ output, next, save }) => {
    await next("playing");
    await next("checked");
    await sleep(2500);
    const edits = [
      (text) => text.replaceAll(/\bA(\d)\b/g, "B$1"),
      (text) => text.replace(/^tempo: .*$/m, "tempo: 130"),
      (text) => text.replaceAll("adsr: [0, ", "adsr: [4, "),
    ];
    let position = 0;
    for (const edit of edits) {
      const before = output.parts.length;
      save(edit(readExampleScore("chiptune_drive")));
      const event = await next("playing");
      assert.ok(event.latencyMs < LATENCY_BOUND_MS, `${event.latencyMs} ms`);
      const now = (event.bar - 1) * 4 + event.beat;
      // At least the 2.5 s before the first edit, or the second between two: no restart and no jump ahead.
      assert.ok(now > position + 1 && now < position + 25, `beat ${now} after ${position}`);
      position = now;
      await next("checked");
      await sleep(600);
      assert.ok(loud(output.parts.slice(before)));
    }
    assert.ok(output.pending() > 0, "the output ran dry");
  });
  assert.equal(summary.versions, 4);
});

test("a change to an imported instrument library is watched and a broken library keeps the valid tune playing", async () => {
  const box = sandbox("sidsource-live-library-test-");
  const library = box.write("kit.yaml", [
    "sidsource: 1.8", "library: { name: test-kit, version: 1.0.0, licence: CC0-1.0, provenance: { author: test, source: original, created: 2026-12-31 } }",
    "instruments:", "  tone: { waveform: pulse, pulse_width: 0.35, adsr: [0, 5, 10, 2] }", "",
  ].join("\n"));
  const file = box.write("song.yaml", [
    "sidsource: 1.8", "title: Imported instrument live test", "tempo: 120", "imports: [{ as: kit, from: ./kit.yaml }]",
    "voices:", "  - id: 1", "    instrument: kit.tone", "    patterns: { A: { groove: 'C4 E4 G4 E4', length: 1 } }",
    "sections:", "  a: { bars: 4, layers: { v1: A } }", "  b: { bars: 4, layers: { v1: A } }",
    "  c: { bars: 4, layers: { v1: A } }", "timeline: [a, b, c]", "",
  ].join("\n"));
  const events = eventQueue();
  const stop = new AbortController();
  const output = clockOutput();
  const done = playLive({ file, cwd: box.dir, output, signal: stop.signal, onEvent: (event) => events.push(event) });
  done.catch(() => {});
  const next = (type) => events.next((event) => event.type === type, `a ${type} event`);
  try {
    await next("playing");
    await next("checked");
    await sleep(300);
    const before = output.written;
    fs.writeFileSync(library, [
      "sidsource: 1.8", "library: { name: test-kit, version: 1.0.0, licence: CC0-1.0, provenance: { author: test, source: original, created: 2026-12-31 } }",
      "instruments:", "  tone: { waveform: saw, pulse_width: 0.35, adsr: [0, 5, 10, 2] }", "",
    ].join("\n"));
    const changed = await next("playing");
    assert.ok(changed.latencyMs < LATENCY_BOUND_MS, `${changed.latencyMs} ms`);
    await next("checked");
    await sleep(300);
    assert.ok(output.written > before + RATE / 10);
    assert.ok(loud(output.parts.slice(-8)), "the imported instrument continues to produce sound");

    fs.writeFileSync(library, "sidsource: [\n");
    const error = await next("error");
    assert.equal(error.keptPlaying, true);
    assert.match(error.message, /kit\.yaml|YAML|parse/i);
    const held = output.written;
    await sleep(300);
    assert.ok(output.written > held + RATE / 10, "the last valid version keeps playing");
  } finally {
    stop.abort();
    await within(done.catch(() => {}), "the end of live");
    box.done();
  }
});

test("an invalid save is reported with its place and the last version plays on", async () => {
  await living(scoreOf(120), {}, async ({ output, next, save }) => {
    await next("playing");
    await sleep(400);
    save(scoreOf(120, "[C4, H9, G4, E4]"));
    const error = await next("error");
    assert.equal(error.keptPlaying, true);
    assert.deepEqual([error.line, typeof error.column], [7, "number"]);
    const before = output.written;
    await sleep(300);
    assert.ok(output.written > before + RATE / 10);
    save(scoreOf(120, "[C4, F4, G4, E4]"));
    const { bar, beat } = await next("playing");
    assert.ok((bar - 1) * 4 + beat > 1.2);
  });
});

test("a mistake that only the whole compile finds brings the last valid version back", async () => {
  const text = readExampleScore("chiptune_drive");
  await living(text, {}, async ({ output, next, save }) => {
    await next("checked");
    await sleep(300);
    // At this tempo a slide in the fourth section does not reach its target.
    save(text.replace(/^tempo: .*$/m, "tempo: 150"));
    await next("playing");
    const error = await next("error");
    assert.match(error.path, /timeline\[3\]/);
    const before = output.parts.length;
    await sleep(500);
    assert.ok(loud(output.parts.slice(before)));
    save(text.replace(/^tempo: .*$/m, "tempo: 130"));
    await next("checked");
  });
});

test("a score that became shorter goes on from its start, and one with an end finishes", async () => {
  await living(scoreOf(200), { fromBar: 12 }, async ({ next, save }) => {
    assert.equal((await next("playing")).bar, 12);
    save(scoreOf(200).replace("timeline: [a, b, c, d]", "timeline: [a]"));
    assert.equal((await next("playing")).bar, 1);
    save(scoreOf(220).replace("timeline: [a, b, c, d]", "timeline: [a]\nend: true"));
    await next("playing");
    await next("finished");
    save(scoreOf(210).replace("timeline: [a, b, c, d]", "timeline: [a]"));
    // A new start takes --from-bar again, as far as the score has that bar.
    assert.equal((await next("playing")).bar, 4);
  });
});

/** The status of a request for `target`, with exactly these headers. */
const status = (url, target, headers = {}, method = "GET") => new Promise((resolve, reject) => {
  const { hostname, port } = new URL(url);
  http.request({ hostname, port, path: target, method, headers }, (response) => { response.resume(); resolve(response.statusCode); }).on("error", reject).end();
});

test("the page is served to its own address only", async () => {
  const output = await openPageOutput(RATE);
  try {
    const { pathname, port, hostname, origin } = new URL(output.url);
    assert.equal(hostname, "127.0.0.1");
    for (const file of ["", "live.js", "socket.js", "worklet.js"]) assert.equal(await status(output.url, pathname + file), 200);
    assert.equal(await status(output.url, "/"), 403);
    assert.equal(await status(output.url, `/${"0".repeat(32)}/`), 403);
    assert.equal(await status(output.url, pathname, { host: `attacker.example:${port}` }), 403);
    assert.equal(await status(output.url, pathname, { origin: "https://attacker.example" }), 403);
    // A client may shorten this path before it sends it.
    assert.ok([403, 404].includes(await status(output.url, `${pathname}../../package.json`)));
    assert.equal(await status(output.url, `${pathname}constructor`), 404);
    assert.equal(await status(output.url, pathname, {}, "POST"), 405);
    const opens = (headers, at = "sound") => new Promise((resolve) => {
      const socket = new WebSocket(`${origin.replace("http", "ws")}${pathname}${at}`, { headers });
      socket.onopen = () => { socket.close(); resolve(true); };
      socket.onerror = () => resolve(false);
    });
    assert.equal(await opens({ origin }), true);
    assert.equal(await opens({ origin: "https://attacker.example" }), false);
    assert.equal(await opens({ origin }, "other"), false);
  } finally {
    await output.close();
  }
});

test("the command sends a save to the page, from the installed program to the samples", async () => {
  const box = sandbox("sidsource-live-cli-");
  box.write("song.yaml", scoreOf(120));
  const bin = fileURLToPath(new URL("../src/bin.ts", import.meta.url));
  const loader = process.versions.bun ? [] : ["--import", "tsx/esm"];
  const child = spawn(process.execPath, [...loader, bin, "live", path.join(box.dir, "song.yaml"), "--browser", "--no-open", "--json"], { cwd: fileURLToPath(new URL("..", import.meta.url)), stdio: ["ignore", "pipe", "inherit"] });
  const events = eventQueue();
  let rest = "";
  child.stdout.setEncoding("utf8").on("data", (data) => {
    const lines = (rest + data).split("\n");
    rest = lines.pop();
    for (const line of lines) if (line) events.push(JSON.parse(line));
  });
  const next = (type) => events.next((event) => event.type === type, `a ${type} event`);
  let timer, socket;
  try {
    const { url } = await next("listening");
    const { origin, pathname } = new URL(url);
    // Stands in for the page: takes the samples at the speed of the clock and reports them as played.
    socket = new WebSocket(`${origin.replace("http", "ws")}${pathname}sound`, { headers: { origin } });
    socket.binaryType = "arraybuffer";
    let samples = 0, sounding = false, begun = 0;
    socket.onmessage = ({ data }) => {
      if (typeof data === "string") return;
      begun ||= performance.now();
      samples += data.byteLength / 2;
      sounding ||= loud([new Int16Array(data)]);
    };
    await within(new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; }), "the socket");
    await next("playing");
    assert.equal(samples, 0, "sound before the page asked for it");
    socket.send(JSON.stringify({ type: "start" }));
    timer = setInterval(() => socket.send(JSON.stringify({ type: "played", samples: Math.min(samples, begun && (performance.now() - begun) / 1000 * RATE), underruns: 0 })), 10);
    await sleep(1500);
    assert.ok(sounding && samples > RATE);
    fs.writeFileSync(path.join(box.dir, "song.yaml"), scoreOf(140));
    const event = await next("playing");
    assert.ok(event.latencyMs < LATENCY_BOUND_MS, `${event.latencyMs} ms`);
    assert.ok((event.bar - 1) * 4 + event.beat > 1);
  } finally {
    clearInterval(timer);
    socket?.close();
    child.kill("SIGINT");
    await within(new Promise((resolve) => { if (child.exitCode !== null || child.signalCode) resolve(); else child.once("exit", resolve); }), "the end of the command");
    box.done();
  }
});

test("wrong arguments of live are usage errors", async () => {
  for (const args of [[], ["a.yaml", "b.yaml"], ["a.yaml", "--solo", "1", "--mute", "2"], ["a.yaml", "--loop-section", "x", "--no-loop"], ["a.yaml", "--port", "0"], ["a.yaml", "--player", "aplay", "--browser"]]) {
    let err = "";
    assert.equal(await runLiveCli(args, { cwd: process.cwd(), out() {}, err: (text) => { err += text; } }), 2, args.join(" "));
    assert.match(err, /sidsource/);
  }
});
