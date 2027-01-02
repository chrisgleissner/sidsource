import test from "#test/runner";
import assert from "#test/assert";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { spawn } from "node:child_process";
import { Worker } from "node:worker_threads";
import { fileURLToPath } from "node:url";
import { createLibsidplayfpEngine } from "../src/engine/libsidplayfp.ts";
import { Cpu6502 } from "../src/sidSourceEmulator.ts";
import { arrangeSidSource, OP, planSidSourceSidExport } from "../src/sidSourceCompiler.ts";
import { listSidSourceExamples, readExampleScore } from "../src/sidSourceOps.ts";
import { parseSidSource } from "../src/sidsource.ts";
import { noteInstruments } from "../src/sidsource16/player.ts";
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

// At 8000 Hz a sample takes 123 cycles of a PAL machine, more than the shortest step of the pump.
for (const emulation of ["sidlite", "residfp"]) test(`the endless engine renders at 8000 Hz: ${emulation}`, async () => {
  const tune = tuneOf(readExampleScore("arp_ballad"));
  const pump = new SidPump(await loadEngine(emulation), { sid: tune.sid, clock: tune.clock, sampleRate: 8000 });
  try {
    const trace = new PlayerTrace(tune.sid, tune.clock);
    const log = new VersionLog(0, trace.state());
    let turn = registerChanges(pump.registers, log.registers);
    log.add(trace.log(200));
    let samples = 0;
    for (let i = 0; i < 20; i++) samples += pump.render(0.05, () => { const events = [...turn, ...log.next()]; turn = []; return events; }).length;
    // 20 renders of 0.05 s are at most 8000 samples; the engine runs a little less than the cycles asked for.
    assert.ok(samples > 7200 && samples <= 8000, `${samples} samples`);
  } finally {
    pump.dispose();
  }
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

function registerWindow(tune, position, count) {
  const trace = new PlayerTrace(tune.sid, tune.clock);
  const first = callAt(mapOf(tune), position);
  assert.notEqual(first, undefined);
  trace.skipTo(first);
  const initial = trace.state();
  const calls = trace.log(count);
  return {
    calls,
    makeLog() {
      const log = new VersionLog(first, initial);
      log.add(calls);
      return log;
    },
  };
}

const pulseWidthAt = (registers, low) => (registers.get(low) ?? 0) | ((registers.get(low + 1) ?? 0) << 8);

function pulseBounds({ pw, pulsetable: table }, callsSinceAttack) {
  // These fixtures start with a set and use integer ramps.
  const [set, ...ramps] = table.steps;
  assert.ok(!set.add && !table.wrap && !table.continue && ramps.every(({ add, fraction }) => add && !fraction));
  const edges = [0];
  for (const { value, frames, cadence = 1 } of ramps) {
    edges.push(edges.at(-1) + value * Math.ceil(frames / cadence));
  }
  const low = Math.min(...edges), high = Math.max(...edges);
  // An attack within the sweep sets the base width but can start at either end of the ramp.
  const span = high - low;
  const loop = table.loop > 0 ? table.steps.slice(table.loop) : [];
  const loopCalls = loop.reduce((sum, { frames }) => sum + frames, 0);
  const drift = loopCalls ? (edges.at(-1) - edges[table.loop - 1]) * Math.floor(callsSinceAttack / loopCalls) : 0;
  return [
    Math.max(1, Math.min(set.value + low, pw - span) + Math.min(0, drift)),
    Math.min(4094, Math.max(set.value + high, pw + span) + Math.max(0, drift)),
  ];
}

test("every example with sections can be played, in part and whole, and both make the same sound", async () => {
  const engine = await loadEngine("sidlite");
  for (const { name } of listSidSourceExamples()) {
    const doc = parseSidSource(readExampleScore(name));
    if (doc.songs || doc.timeline.length < 3) continue;
    const bar = Math.ceil(doc.song.length_bars / 2);
    const build = (score, options) => buildPlayTune({ kind: "score", format: "sidsource", doc: score, notes: [] }, { target: "local", loop: true, noSamples: true, ...options });
    const tunes = [build(doc), build(doc, { fromBar: bar, sections: 2 })];
    assert.equal(tunes[0].notes.some((note) => /digi samples are not heard/.test(note)), doc.samples !== undefined, name);
    const position = { bar, beat: 1 };
    const windows = tunes.map((tune) => registerWindow(tune, position, 100));
    const states = tunes.map((tune, i) => {
      const { calls, makeLog } = windows[i];
      const touched = new Set([...calls.events].filter((_, i) => i % 2).map((entry) => entry >>> 8));
      const pump = new SidPump(engine, { sid: tune.sid, clock: tune.clock, sampleRate: RATE });
      try {
        const log = makeLog();
        let turn = registerChanges(pump.registers, log.registers);
        const parts = Array.from({ length: 4 }, () => pump.render(0.05, () => { const events = [...turn, ...log.next()]; turn = []; return events; }));
        assert.ok(loud(parts), `${name} is silent`);
      } finally {
        pump.dispose();
      }
      // The pump queues calls at different times when a slot takes more cycles. Compare the same call offset.
      const compared = makeLog();
      assert.ok(compared.skipTo(calls.first + 10));
      return new Map([...compared.registers].filter(([address]) => touched.has(address)));
    });
    const part = tunes[1];
    const arrange = (tune) => arrangeSidSource(planSidSourceSidExport(tune.score.doc).doc);
    const partArrangement = arrange(part);
    const pulseVoices = partArrangement.voices.flatMap((_, slot) => {
      const source = partArrangement.mirrors?.find(([, mirror]) => mirror === slot)?.[0] ?? slot;
      if (!partArrangement.voices[source].notes.some((note) => noteInstruments(note).some((inst) => partArrangement.instruments[inst].pulsetable?.reset === false))) return [];
      return [{ source, low: partArrangement.chips[Math.floor(slot / 3)].address + (slot % 3) * 7 + 2 }];
    });
    if (pulseVoices.length) {
      const wholeArrangement = arrange(tunes[0]);
      const reduced = build(part.score.doc, { loop: false });
      const reference = registerWindow(reduced, { bar: part.score.bars.indexOf(bar) + 1, beat: 1 }, 100);
      const logs = [...windows, reference].map(({ makeLog }) => makeLog());
      // Earlier sections can leave a different table position. Check the widths against the written ramps and
      // compare every call with a whole score that starts at the same section as the part.
      for (let i = 0; i < 100; i++) {
        logs.forEach((log) => log.next());
        for (const { source, low } of pulseVoices) {
          const widths = logs.map(({ registers }) => pulseWidthAt(registers, low));
          const label = `${name}, pulse register $${low.toString(16)}, call offset ${i}`;
          assert.equal(widths[1], widths[2], label);
          for (const [j, arrangement] of [wholeArrangement, partArrangement].entries()) {
            const frame = logs[j].call - 1;
            const note = arrangement.voices[source].notes.findLast(({ start }) => start <= frame);
            if (!note) {
              assert.equal(widths[j], 0, label);
              continue;
            }
            const inst = note.sets?.findLast((set) => set.frame <= frame && set.inst !== undefined)?.inst ?? note.inst;
            const instrument = arrangement.instruments[inst];
            if (instrument.pulsetable?.reset !== false) continue;
            const [min, max] = pulseBounds(instrument, frame - note.start + 1);
            assert.ok(widths[j] >= min && widths[j] <= max, `${label}: width ${widths[j]} outside ${min}..${max}`);
          }
        }
      }
      if (name === "ultisid_orchestra") {
        const trace = new PlayerTrace(tunes[0].sid, tunes[0].clock);
        const lead = wholeArrangement.voices[2];
        const restart = lead.events.find(({ bytes }) => bytes[0] === OP.RESTART);
        assert.ok(restart);
        trace.skipTo(restart.frame - 1);
        const widths = Array.from({ length: 3 }, () => {
          trace.log(1);
          return pulseWidthAt(new Map(Array.from(trace.state(), (entry) => [entry >>> 8, entry & 0xff])), 0xd410);
        });
        // Range and same-start checks alone accept a sweep frozen at a legal width. The first solo note starts
        // at 1229 and adds 12 per call, including the two restart calls at offsets 30 and 31.
        assert.deepEqual(widths, [1577, 1589, 1601], "solo pulse width through the written hard restart");
      }
    }
    // The part does not write the registers of voices that are silent in it, and starts without the state of earlier sections.
    const pulseAddresses = new Set(pulseVoices.flatMap(({ low }) => [low, low + 1]));
    const shared = [...states[1]].filter(([address]) => states[0].has(address) && !pulseAddresses.has(address));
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

/** Lets `deliver` decide when the messages of the compiling thread arrive. Returns the undo. */
function interceptWorker(deliver) {
  const emit = Worker.prototype.emit;
  Worker.prototype.emit = function (name, ...args) {
    if (name !== "message") return emit.call(this, name, ...args);
    deliver(args[0], (message) => emit.call(this, name, message));
    return true;
  };
  return () => { Worker.prototype.emit = emit; };
}

test("a part that arrives after the whole score was compiled does not take the whole away", async () => {
  let part;
  // The order in which the message that drops old versions reaches the thread after it posted the whole score.
  const undo = interceptWorker((message, arrive) => {
    if (message.type === "version" && message.stage === "part") { part = message; return; }
    if (message.type === "version" && part) { const held = part; part = undefined; arrive(held); }
    arrive(message);
  });
  try {
    await living(scoreOf(240), {}, async ({ output, next }) => {
      let shown;
      const reached = new Promise((resolve) => { shown = resolve; });
      output.show = ({ bar }) => { if (bar >= 9) shown(); };
      await next("checked");
      // The first calls that are sent cover six bars; more arrive only for a version that is still there.
      await within(reached, "bar 9", 30_000);
    });
  } finally {
    undo();
  }
});

test("a broken save that is read before the whole compile of the good one does not cancel it", async () => {
  const box = sandbox("sidsource-live-worker-test-");
  const file = box.write("song.yaml", scoreOf(120));
  const bootstrap = `import("tsx/esm/api").then(({ register }) => { register(); return import(${JSON.stringify(new URL("../src/play/live/worker.ts", import.meta.url).href)}); });`;
  const worker = new Worker(process.versions.bun ? new URL("../src/play/live/worker.ts", import.meta.url) : bootstrap, {
    ...(process.versions.bun ? {} : { eval: true }),
    workerData: { path: file, cwd: box.dir, allowDirs: [], selection: {}, loop: true },
  });
  const events = eventQueue();
  let onFiles;
  worker.on("message", (message) => {
    if (message.type === "files") onFiles?.();
    else events.push(message);
  });
  const answer = (id, type) => events.next((m) => m.id === id && m.type === type, `${type} ${id}`);
  try {
    worker.postMessage({ type: "build", id: 1 });
    await answer(1, "version");
    fs.writeFileSync(file, scoreOf(140));
    // "files" is sent before the part is compiled, so the next request waits when that compile ends.
    onFiles = () => {
      onFiles = undefined;
      fs.writeFileSync(file, scoreOf(140, "[C4, H9]"));
      worker.postMessage({ type: "build", id: 3 });
    };
    worker.postMessage({ type: "build", id: 2 });
    await answer(3, "error");
    const stages = events.all.filter((m) => m.type === "version" || m.type === "error").map((m) => `${m.id} ${m.stage ?? "error"}`);
    assert.deepEqual(stages.filter((s) => !s.startsWith("1 ")), ["2 part", "2 whole", "3 error"]);
  } finally {
    await worker.terminate();
    box.done();
  }
});

test("a broken save over a part whose whole score has a mistake brings the last whole version back", async () => {
  const text = readExampleScore("chiptune_drive");
  let save, broke = false;
  // The mistake of the whole compile is dropped here, as it is when the next answer follows at once.
  const undo = interceptWorker((message, arrive) => {
    if (message.type === "error" && !broke) { broke = true; save("sidsource: [\n"); return; }
    arrive(message);
  });
  const postMessage = Worker.prototype.postMessage;
  const asked = [];
  let onAsk;
  Worker.prototype.postMessage = function (message, ...rest) {
    if (message.type === "more") { asked.push(message.key); onAsk?.(); }
    return postMessage.call(this, message, ...rest);
  };
  try {
    await living(text, {}, async (live) => {
      save = live.save;
      await live.next("playing");
      await live.next("checked");
      // At this tempo a slide in the fourth section does not reach its target.
      live.save(text.replace(/^tempo: .*$/m, "tempo: 150"));
      // The part plays unless its calls are over when it arrives, on a slow computer; either way the first version returns.
      const error = await live.next("error");
      assert.equal(error.keptPlaying, true);
      asked.length = 0;
      // More calls are asked for of the version that plays: the first one, not the part that does not repeat.
      await within(new Promise((resolve) => { onAsk = resolve; }), "a request for more calls", 30_000);
      assert.equal(asked[0], "1whole", asked.join(" "));
      assert.ok(loud(live.output.parts.slice(-8)));
    });
  } finally {
    Worker.prototype.postMessage = postMessage;
    undo();
  }
});

test("a score that is invalid from the start stops instead of playing its first sections only", async () => {
  const text = readExampleScore("chiptune_drive").replace(/^tempo: .*$/m, "tempo: 150");
  await living(text, {}, async ({ output, next }) => {
    let status;
    output.show = (shown) => { status = shown; };
    const error = await next("error");
    assert.equal(error.keptPlaying, false);
    // The page says that the last valid version plays on only where one does.
    assert.equal(status.keptPlaying, false);
    const written = output.written;
    await sleep(300);
    assert.equal(output.written, written);
  });
});

const titled = (title, tempo = 120) => scoreOf(tempo).replace("title: Live", `title: ${title}`);
const playing = async (next, title) => { for (;;) { const event = await next("playing"); if (event.title === title) return event; } };

test("the ways in which editors save are followed", async () => {
  await living(titled("first"), {}, async ({ box, file, output, next }) => {
    const sounds = async () => {
      const before = output.written;
      await sleep(400);
      assert.ok(output.written > before + RATE / 10 && loud(output.parts.slice(-8)));
    };
    await playing(next, "first");
    // A new file renamed over the old one, twice: the second time the file that was watched is gone.
    for (const title of ["renamed", "renamed-again"]) {
      fs.writeFileSync(`${file}.tmp`, titled(title));
      fs.renameSync(`${file}.tmp`, file);
      await playing(next, title);
    }
    // The old file renamed away as a backup, then a new one written.
    fs.renameSync(file, `${file}~`);
    await sleep(20);
    fs.writeFileSync(file, titled("backup"));
    await playing(next, "backup");
    // Emptied, then written in two parts.
    const text = titled("parts");
    const half = text.indexOf("sections:");
    const descriptor = fs.openSync(file, "w");
    await sleep(20);
    fs.writeSync(descriptor, text.slice(0, half));
    await sleep(20);
    fs.writeSync(descriptor, text.slice(half));
    fs.closeSync(descriptor);
    await playing(next, "parts");
    // Two saves in a row: the second one is what plays in the end.
    fs.writeFileSync(file, titled("quick-one"));
    fs.writeFileSync(file, titled("quick-two"));
    await playing(next, "quick-two");
    await sounds();
  });
});

test("an import that is added while playing is watched, also before its file exists, and a removed one is not", async () => {
  const kit = (waveform) => [
    "sidsource: 1.8", "library: { name: test-kit, version: 1.0.0, licence: CC0-1.0, provenance: { author: test, source: original, created: 2026-12-31 } }",
    "instruments:", `  tone: { waveform: ${waveform}, pulse_width: 0.35, adsr: [0, 5, 10, 2] }`, "",
  ].join("\n");
  const plain = titled("plain").replace("sidsource: 1.7", "sidsource: 1.8");
  const imported = titled("imported").replace("sidsource: 1.7", "sidsource: 1.8")
    .replace("voices:", "imports: [{ as: kit, from: ./lib/kit.yaml }]\nvoices:").replace("  - id: 1", "  - id: 1\n    instrument: kit.tone");
  await living(plain, {}, async ({ box, next, save }) => {
    await playing(next, "plain");
    await next("checked");
    save(imported);
    const error = await next("error");
    assert.equal(error.keptPlaying, true);
    // Neither the library nor its directory was there when the score was saved.
    fs.mkdirSync(path.join(box.dir, "lib"));
    box.write("lib/kit.yaml", kit("pulse"));
    await playing(next, "imported");
    await next("checked");
    box.write("lib/kit.yaml", kit("saw"));
    await playing(next, "imported");
    await next("checked");
    save(plain);
    await playing(next, "plain");
    await next("checked");
    box.write("lib/kit.yaml", "sidsource: [\n");
    await sleep(600);
    save(titled("end").replace("sidsource: 1.7", "sidsource: 1.8"));
    // The next event is that of the save: the broken library, which nothing imports now, caused none.
    for (;;) {
      const event = await within(Promise.race([next("playing"), next("error")]), "the save");
      assert.equal(event.type, "playing", event.message);
      if (event.title === "end") break;
    }
  });
});

test("the page that was opened last has the sound", async () => {
  const output = await openPageOutput(RATE);
  const sockets = [];
  try {
    const { origin, pathname } = new URL(output.url);
    const open = async () => {
      const socket = new WebSocket(`${origin.replace("http", "ws")}${pathname}sound`, { headers: { origin } });
      socket.binaryType = "arraybuffer";
      const messages = eventQueue();
      socket.onmessage = ({ data }) => messages.push(typeof data === "string" ? JSON.parse(data) : { type: "sound", samples: data.byteLength / 2 });
      sockets.push(socket);
      await within(new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; }), "the socket");
      return { socket, messages, next: (type) => messages.next((message) => message.type === type, type) };
    };
    const started = async (client) => {
      client.socket.send(JSON.stringify({ type: "start" }));
      for (let turn = 0; output.pending() === undefined; turn++) { assert.ok(turn < 500, "the start was not taken"); await sleep(10); }
    };
    const first = await open();
    await started(first);
    output.write(new Int16Array(441));
    assert.equal((await first.next("sound")).samples, 441);
    const second = await open();
    await first.next("replaced");
    // The new page has not asked for sound yet, and the old one is no longer heard.
    assert.equal(output.pending(), undefined);
    await started(second);
    output.write(new Int16Array(882));
    assert.equal((await second.next("sound")).samples, 882);
    assert.equal(first.messages.all.filter((message) => message.type === "sound").length, 1);
    // The first page may close late; that does not take the sound from the second.
    first.socket.close();
    await sleep(100);
    assert.notEqual(output.pending(), undefined);
  } finally {
    for (const socket of sockets) socket.close();
    await output.close();
  }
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

test("--port asks for the page also where paplay is installed", { skip: process.platform !== "linux" }, async () => {
  const box = sandbox("sidsource-live-port-");
  box.write("song.yaml", scoreOf(120));
  // A stand-in that takes the samples; it is the only program on PATH, so the paplay of this computer cannot start.
  fs.writeFileSync(path.join(box.dir, "paplay"), "#!/bin/sh\nexec /bin/cat >/dev/null\n", { mode: 0o755 });
  const free = await new Promise((resolve) => {
    const server = http.createServer().listen(0, "127.0.0.1", () => { const { port } = server.address(); server.close(() => resolve(port)); });
  });
  const bin = fileURLToPath(new URL("../src/bin.ts", import.meta.url));
  const loader = process.versions.bun ? [] : ["--import", "tsx/esm"];
  const child = spawn(process.execPath, [...loader, bin, "live", path.join(box.dir, "song.yaml"), "--port", String(free), "--no-open", "--json"],
    { cwd: fileURLToPath(new URL("..", import.meta.url)), env: { PATH: box.dir }, stdio: ["ignore", "pipe", "inherit"] });
  try {
    const first = await within(new Promise((resolve) => child.stdout.once("data", resolve)), "the first event");
    const event = JSON.parse(String(first).split("\n")[0]);
    assert.equal(event.output, "browser");
    assert.ok(event.url.startsWith(`http://127.0.0.1:${free}/`), event.url);
  } finally {
    child.kill("SIGINT");
    await within(new Promise((resolve) => { if (child.exitCode !== null || child.signalCode) resolve(); else child.once("exit", resolve); }), "the end of the command");
    box.done();
  }
});

test("wrong arguments of live are usage errors", async () => {
  for (const args of [[], ["a.yaml", "b.yaml"], ["a.yaml", "--solo", "1", "--mute", "2"], ["a.yaml", "--loop-section", "x", "--no-loop"], ["a.yaml", "--port", "0"], ["a.yaml", "--player", "aplay", "--browser"], ["a.yaml", "--player", "aplay", "--port", "8000"]]) {
    let err = "";
    assert.equal(await runLiveCli(args, { cwd: process.cwd(), out() {}, err: (text) => { err += text; } }), 2, args.join(" "));
    assert.match(err, /sidsource/);
  }
});
