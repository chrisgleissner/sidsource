// The native adapter of Furnace: what furnace-regdump (scripts/furnace-regdump) logs for hand-made modules, compared
// with the audio that the pinned official Furnace renders from the same bytes.
import test from "#test/runner";
import assert from "#test/assert";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { CHIP_C64_6581, parseFurnace, writeFurnace } from "../src/interchange/furnace.js";
import { furnaceAdapter, FURNACE_HARNESS_SHA256, FURNACE_SOURCE_SHA256 } from "../src/verify/native/adapters/furnace.ts";
import { compareMusical } from "../src/verify/native/compareMusical.ts";
import { compareRegister } from "../src/verify/native/compareRegister.ts";
import { loadLock } from "../scripts/fetch-differential-tools.mjs";
import { skipUnless } from "./helpers/differentialTools.mjs";

const regdump = process.env.FURNACE_REGDUMP;
const furnace = process.env.FURNACE_BIN;
const skip = skipUnless("FURNACE_REGDUMP", Boolean(regdump) && fs.existsSync(regdump), "FURNACE_REGDUMP does not name furnace-regdump");
const skipAudio = skip || skipUnless("FURNACE_BIN", Boolean(furnace) && fs.existsSync(furnace), "FURNACE_BIN does not name a Furnace program");

// A module without chip settings runs its SID at the NTSC clock; the tick rate is one of its own.
const CLOCK = 1_022_727;
const RATE = 985_248 / 19_656;
const TICKS = 6;
const ROWS = 32;
const OFF = 180;
// Furnace note numbers: 108 is C-4, and 117 is A-4 (440 Hz).
const A4 = 117;
const hertz = (note) => 440 * 2 ** ((note - A4) / 12);
const MELODY = [{ row: 0, note: A4 }, { row: 8, note: A4 + 12 }, { row: 16, note: A4 + 4 }, { row: 24, note: A4 - 5 }];
const SECOND = [{ row: 4, note: A4 - 12 }, { row: 20, note: A4 + 7 }];

const pattern = (notes) => {
  const rows = Array.from({ length: ROWS }, () => ({ note: -1, ins: -1, vol: -1 }));
  for (const { row, note } of notes) {
    rows[row] = { note, ins: 0, vol: -1 };
    rows[row + 3] = { note: OFF, ins: -1, vol: -1 };
  }
  return rows;
};

/** A module of one SID with a sawtooth instrument of instant attack and release, so that notes are bursts of sound. */
const build = (subsongs, chip = CHIP_C64_6581) => writeFurnace({
  name: "regdump fixture", author: "SIDWave", chip, speed: TICKS, tickRate: RATE, patternLength: ROWS, orders: [[0, 0, 0]],
  instruments: [{ name: "saw", flags1: 2, flags2: 0, ad: 0x00, sr: 0xf0, duty: 2048 }],
  patterns: [0, 1, 2].map((channel) => subsongs.map((notes) => pattern(channel === 0 ? notes : []))),
});

/** Adds a second subsong to a module of `writeFurnace`, which plays pattern 1 of each channel. */
function withSecondSubsong(module) {
  const mark = Buffer.from([1, 0, 1, 0, ...new Array(12).fill(0), 0, 0, 0x80, 0x3f]);
  const at = module.indexOf(mark);
  assert.ok(at > 0, "the subsong count of the module");
  const count = at + 6;
  const file = Buffer.concat([module.subarray(0, count + 4), Buffer.alloc(4), module.subarray(count + 4)]);
  file[count] = 1;
  const old = [];
  for (let p = 32; p < module.length; p += 8 + module.readUInt32LE(p + 4)) old.push(p);
  const infoEnd = 40 + module.readUInt32LE(36) + 4;
  file.writeUInt32LE(module.readUInt32LE(36) + 4, 36);
  for (let p = 40; p + 4 <= infoEnd; p++) {
    const value = file.readUInt32LE(p);
    if (old.includes(value) && value !== 32) { file.writeUInt32LE(value + 4, p); p += 3; }
  }
  // The patterns of index 1 belong to the second subsong.
  for (let p = 32; p < file.length; p += 8 + file.readUInt32LE(p + 4)) {
    if (file.toString("latin1", p, p + 4) === "PATN" && file.readUInt16LE(p + 10) === 1) file[p + 8] = 1;
  }
  const rate = Buffer.alloc(4);
  rate.writeFloatLE(RATE);
  const u16 = (v) => Buffer.from([v & 0xff, v >> 8]);
  const body = Buffer.concat([
    Buffer.from([0, TICKS, TICKS, 1]), rate, u16(ROWS), u16(1), Buffer.from([4, 16]), u16(1), u16(1), Buffer.from("second\0\0", "latin1"),
    Buffer.from([1, 1, 1]), Buffer.from([1, 1, 1]), Buffer.alloc(3), Buffer.alloc(3), Buffer.alloc(3), Buffer.alloc(3),
    Buffer.from([1]), Buffer.from([TICKS, ...new Array(15).fill(0)]),
  ]);
  const head = Buffer.alloc(8);
  head.write("SONG", 0, "latin1");
  head.writeUInt32LE(body.length, 4);
  file.writeUInt32LE(file.length, count + 4);
  return Buffer.concat([file, head, body]);
}

const capture = (bytes, options = {}) => furnaceAdapter.capture(bytes, { env: process.env, ...options });
const captured = async (bytes, options) => {
  const project = await capture(bytes, options);
  assert.equal(project.reason, undefined, project.message);
  return project;
};

/** The calls that set the gate bit of voice 1, with the frequency register at the end of that call. */
function gateOns(run) {
  const found = [];
  let gate = 0, low = 0, high = 0;
  for (let call = 0; call <= run.calls; call++) {
    let on = false;
    for (let i = run.first[call]; i < run.first[call + 1]; i++) {
      if (run.register[i] === 0) low = run.value[i];
      if (run.register[i] === 1) high = run.value[i];
      if (run.register[i] !== 4) continue;
      if (run.value[i] & 1 && !gate) on = true;
      gate = run.value[i] & 1;
    }
    if (on) found.push({ call, hertz: ((high << 8) | low) * CLOCK / 2 ** 24 });
  }
  return found;
}

const assertNotes = (run, notes, passes = 2) => {
  const expected = Array.from({ length: passes }, (_, pass) => notes.map((n) => ({ call: 1 + (pass * ROWS + n.row) * TICKS, note: n.note }))).flat();
  const found = gateOns(run);
  assert.deepEqual(found.map((g) => g.call), expected.map((e) => e.call), "the calls with a gate-on");
  for (const [i, g] of found.entries()) {
    assert.ok(Math.abs(g.hertz / hertz(expected[i].note) - 1) < 0.003, `pitch of gate-on ${i}: ${g.hertz} Hz for ${hertz(expected[i].note)} Hz`);
  }
};

test("every subsong is captured with its gate-ons on the calls of its rows, at the pitch of the notes, and two runs are equal", { skip }, async () => {
  const module = withSecondSubsong(build([MELODY, SECOND]));
  const one = await captured(module);
  assert.equal(one.subtunes.length, 2);
  assertNotes(one.subtunes[0].execution, MELODY);
  assertNotes(one.subtunes[1].execution, SECOND);
  for (const [index, expected] of [MELODY, SECOND].entries()) {
    const song = parseFurnace(module, index + 1);
    const rows = song.patterns.get(song.orders[0][0]);
    const notes = [...rows.entries()].filter(([, cell]) => cell.note !== undefined && cell.note < OFF);
    assert.deepEqual(notes.map(([row, { note }]) => ({ row, note })), expected);
  }
  const run = one.subtunes[0].execution;
  assert.equal(run.clock, "NTSC");
  assert.equal(run.cyclesPerCall, 20_404);
  assert.equal(run.timing, "call");
  assert.equal(run.loop, undefined, "a recurrence cannot be proven without a machine state");
  assert.equal(run.calls, 2 * ROWS * TICKS, "two passes of the song");
  assert.equal(one.player.sha256, crypto.createHash("sha256").update(fs.readFileSync(regdump)).digest("hex"));
  const two = await captured(module);
  assert.deepEqual(two, { ...one, subtunes: one.subtunes.map((s, i) => ({ ...s, restartWindow: two.subtunes[i].restartWindow })) });
  const short = await captured(module, { maxCalls: 10 });
  assert.equal(short.subtunes[0].execution.calls, 10);
});

test("a module compared with itself passes for a limited horizon, not at the level cycle, and a changed note is found", { skip }, async () => {
  const pair = async (notes) => [{ index: 1, alignment: 0, reference: (await captured(build([MELODY]))).subtunes[0].execution, candidate: (await captured(build([notes]))).subtunes[0].execution }];
  const same = await pair(MELODY);
  const register = compareRegister(same);
  assert.equal(register.status, "PASS", register.message);
  assert.equal(register.level, "call");
  assert.equal(register.firstDivergence.cycle, undefined);
  assert.equal(register.limits.cycles, 20_404);
  assert.equal(register.subtunes[0].horizon.complete, false);
  assert.equal(compareMusical(same).status, "PASS");
  const changed = await pair(MELODY.map((n, i) => (i === 1 ? { ...n, note: n.note + 1 } : n)));
  const found = compareRegister(changed);
  assert.equal(found.status, "FAIL");
  assert.equal(found.firstDivergence.call.call, 1 + 8 * TICKS);
  assert.equal(compareMusical(changed).status, "FAIL");
});

/** The samples of channel 1 of a PCM WAV file, and its rate. */
function readWav(file) {
  const data = fs.readFileSync(file);
  let format, samples;
  for (let p = 12; p + 8 <= data.length; p += 8 + data.readUInt32LE(p + 4) + (data.readUInt32LE(p + 4) & 1)) {
    const id = data.toString("latin1", p, p + 4);
    if (id === "fmt ") format = { code: data.readUInt16LE(p + 8), channels: data.readUInt16LE(p + 10), rate: data.readUInt32LE(p + 12), bits: data.readUInt16LE(p + 22) };
    if (id === "data") samples = data.subarray(p + 8, p + 8 + data.readUInt32LE(p + 4));
  }
  assert.equal(format.code, 1, "a PCM file");
  assert.equal(format.bits, 16);
  const step = 2 * format.channels;
  return { rate: format.rate, samples: Float64Array.from({ length: Math.floor(samples.length / step) }, (_, i) => samples.readInt16LE(i * step)) };
}

/** The frequency of a periodic signal, from the first lag at which it repeats (autocorrelation). */
function pitchOf(samples, rate) {
  const mean = samples.reduce((sum, x) => sum + x, 0) / samples.length;
  const at = (lag) => {
    let sum = 0;
    for (let i = 0; i + lag < samples.length; i++) sum += (samples[i] - mean) * (samples[i + lag] - mean);
    return sum / (samples.length - lag);
  };
  const min = Math.floor(rate / 1200), max = Math.ceil(rate / 150);
  const values = Array.from({ length: max + 2 - min }, (_, i) => at(min + i));
  const top = Math.max(...values.slice(1, -1));
  let k = 1;
  while (!(values[k] > 0.9 * top && values[k] >= values[k - 1] && values[k] >= values[k + 1])) k++;
  // The peak between two samples, from a parabola through the three around it.
  const [before, peak, after] = [values[k - 1], values[k], values[k + 1]];
  return rate / (min + k + (before - after) / (2 * (before - 2 * peak + after)));
}

/** Where sound starts after silence, and the pitch of each burst. */
function bursts({ rate, samples }) {
  const window = Math.round(rate / 200);
  const loud = [];
  for (let at = 0; at + window <= samples.length; at += window) {
    const part = samples.subarray(at, at + window);
    loud.push(Math.max(...part) - Math.min(...part) > 1500);
  }
  const found = [];
  for (let i = 0; i < loud.length; i++) {
    if (!loud[i] || loud[i - 1]) continue;
    // 200 ms from the second window on, well inside the note of 3 rows (360 ms).
    found.push({ seconds: (i * window) / rate, hertz: pitchOf(samples.subarray((i + 1) * window, (i + 41) * window), rate) });
  }
  return found;
}

test("the gate-ons of the log are the note starts in the audio of the official Furnace", { skip: skipAudio }, async () => {
  const module = build([MELODY]);
  const run = (await captured(module)).subtunes[0].execution;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sidwave-furnace-"));
  try {
    fs.writeFileSync(path.join(dir, "a.fur"), module);
    const result = spawnSync(furnace, ["-output", "a.wav", "-loops", "0", "a.fur"], { cwd: dir, encoding: "utf8", timeout: 120_000, env: { PATH: process.env.PATH, HOME: dir } });
    assert.equal(result.status, 0, `${result.stdout}${result.stderr}`.slice(-2000));
    const heard = bursts(readWav(path.join(dir, "a.wav")));
    const logged = gateOns(run).slice(0, MELODY.length);
    assert.equal(heard.length, logged.length, "note starts in the audio");
    for (const [i, g] of logged.entries()) {
      const seconds = (g.call - 1) / RATE;
      assert.ok(Math.abs(heard[i].seconds - seconds) < 1 / RATE, `note ${i} is heard at ${heard[i].seconds} s and logged at ${seconds} s`);
      assert.ok(Math.abs(heard[i].hertz / g.hertz - 1) < 0.02, `note ${i} is heard at ${heard[i].hertz} Hz and logged at ${g.hertz} Hz`);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("failures carry their codes", { skip }, async () => {
  const module = build([MELODY]);
  const reason = async (bytes, options) => (await capture(bytes, options)).reason;
  assert.equal(await reason(module, { env: {} }), "player-unavailable");
  assert.equal(await reason(module, { env: { FURNACE_REGDUMP: "/nonexistent/furnace-regdump" } }), "player-unavailable");
  assert.equal(await reason(Buffer.from("not a module")), "player-failed");
  assert.equal(await reason(module, { timeoutMs: 1 }), "timeout");
  assert.equal(await reason(module, { signal: AbortSignal.abort() }), "timeout");
  // Chip 0x80 is the AY-3-8910, which has three channels too.
  assert.equal(await reason(build([MELODY], 0x80)), "unsupported-runtime");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sidwave-furnace-"));
  try {
    const copy = path.join(dir, "furnace-regdump");
    const env = { ...process.env, FURNACE_REGDUMP: copy };
    fs.copyFileSync(regdump, copy);
    fs.chmodSync(copy, 0o755);
    assert.equal(await reason(module, { env }), "player-unverified", "no build record");
    const record = JSON.parse(fs.readFileSync(`${regdump}.json`, "utf8"));
    for (const key of ["source", "harness", "binary"]) {
      fs.writeFileSync(`${copy}.json`, JSON.stringify({ ...record, [key]: "0".repeat(64) }));
      assert.equal(await reason(module, { env }), "player-unverified", key);
    }
    fs.writeFileSync(`${copy}.json`, JSON.stringify(record));
    assert.equal(await reason(module, { env }), undefined);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

const synthetic = (extra) => ({
  clock: "PAL", frequency: CLOCK, cyclesPerCall: 19_656, sidAddresses: [0xd400], calls: 1, firstSlot: 1,
  first: Uint32Array.of(0, 0, 1), cycle: Float64Array.of(19_656), sid: Uint8Array.of(0), register: Uint8Array.of(4), value: Uint8Array.of(0x41),
  environment: { emulator: { name: "a" } }, ...extra,
});

test("writes without a time inside their call reach no cycle level and are compared across emulators", () => {
  const timed = synthetic({ cycle: Float64Array.of(25_000), environment: { emulator: { name: "b" } } });
  const called = synthetic({ timing: "call" });
  const result = compareRegister([{ index: 1, alignment: 0, reference: called, candidate: timed }]);
  assert.equal(result.status, "PASS", result.message);
  assert.equal(result.level, "call");
  assert.equal(result.limits.cycles, 19_656);
  const equal = compareRegister([{ index: 1, alignment: 0, reference: called, candidate: called }]);
  assert.equal(equal.level, "call");
  assert.equal(compareRegister([{ index: 1, alignment: 0, reference: synthetic(), candidate: timed }]).reason, "environment-mismatch");
});

test("the pins of the adapter are those of the lock and of the harness sources", () => {
  assert.equal(loadLock().entries["furnace-source"].sha256, FURNACE_SOURCE_SHA256);
  const harness = ["harness.cpp", "regdump.cmake"].map((name) => fs.readFileSync(new URL(`../scripts/furnace-regdump/${name}`, import.meta.url)));
  assert.equal(crypto.createHash("sha256").update(Buffer.concat(harness)).digest("hex"), FURNACE_HARNESS_SHA256);
});

test("the Furnace adapter imports no SIDWave importer, exporter or tracker parser (V51)", () => {
  const src = fileURLToPath(new URL("../src/", import.meta.url));
  const seen = new Set();
  const walk = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const [, from] of fs.readFileSync(file, "utf8").matchAll(/^(?:import|export)\b[^;]*?\bfrom\s+["']([^"']+)["']/gm)) {
      if (from.startsWith(".")) walk(path.resolve(path.dirname(file), from.replace(/\.js$/, ".ts")));
      else assert.match(from, /^(node:|6502-toolkit\/)/, `${file} imports ${from}`);
    }
  };
  walk(path.join(src, "verify/native/adapters/furnace.ts"));
  assert.ok(seen.size > 1);
  for (const file of seen) assert.match(path.relative(src, file), /^(verify\/native\/|sidSourceEmulator\.ts$)/);
});

/** A stand-in for furnace-regdump that writes `dump`, with the build record that the adapter checks. */
async function withDump(dump, use) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sidwave-furnace-"));
  try {
    const program = path.join(dir, "furnace-regdump");
    fs.writeFileSync(path.join(dir, "dump.json"), JSON.stringify(dump));
    fs.writeFileSync(program, `#!/bin/sh\ncp '${path.join(dir, "dump.json")}' "$2"\n`, { mode: 0o755 });
    const binary = crypto.createHash("sha256").update(fs.readFileSync(program)).digest("hex");
    fs.writeFileSync(`${program}.json`, JSON.stringify({ source: FURNACE_SOURCE_SHA256, harness: FURNACE_HARNESS_SHA256, binary }));
    return await use({ FURNACE_REGDUMP: program });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test("the restart window is that of the chip that plays the instrument", async () => {
  const dump = {
    systems: [0, 2].map((restartTicks) => ({ c64: true, model: "6581", chipClock: CLOCK, restartTicks })),
    subsongs: [{ rate: RATE, ticks: 1, ended: false, stopped: false, samples: false, rateChange: false, loops: [], counts: [0, 0], writes: [] }],
  };
  await withDump(dump, async (env) => {
    const [{ restartWindow }] = (await captured(build([MELODY]), { env })).subtunes;
    assert.deepEqual([0, 1].map((sid) => restartWindow({ sid, voice: 0, call: 4, attackDecay: 0, sustainRelease: 0xf0 }, 1)), [0, 2]);
  });
});

test("the build record must name the pinned source, this harness and this program", async () => {
  await withDump({}, async (env) => {
    const record = `${env.FURNACE_REGDUMP}.json`;
    const good = JSON.parse(fs.readFileSync(record, "utf8"));
    const refused = async () => (await capture(build([MELODY]), { env }));
    for (const [key, message] of [["source", /pinned Furnace source/], ["harness", /this harness/], ["binary", /hash of its build record/]]) {
      fs.writeFileSync(record, JSON.stringify({ ...good, [key]: "0".repeat(64) }));
      const failure = await refused();
      assert.equal(failure.reason, "player-unverified", key);
      assert.match(failure.message, message);
    }
    fs.rmSync(record);
    assert.equal((await refused()).reason, "player-unverified", "no build record");
    assert.equal((await capture(build([MELODY]), { env: {} })).reason, "player-unavailable");
    assert.equal((await capture(build([MELODY]), { env: { FURNACE_REGDUMP: `${env.FURNACE_REGDUMP}-missing` } })).reason, "player-unavailable");
  });
});

test("a harness that crashes, hangs, is aborted or writes no readable log is a failure with its code", async () => {
  const run = async (script, options = {}) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sidwave-furnace-"));
    try {
      const program = path.join(dir, "furnace-regdump");
      fs.writeFileSync(program, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
      const binary = crypto.createHash("sha256").update(fs.readFileSync(program)).digest("hex");
      fs.writeFileSync(`${program}.json`, JSON.stringify({ source: FURNACE_SOURCE_SHA256, harness: FURNACE_HARNESS_SHA256, binary }));
      return await capture(build([MELODY]), { env: { FURNACE_REGDUMP: program }, ...options });
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  };
  const crashed = await run("echo 'cannot load the module' >&2; exit 3");
  assert.deepEqual([crashed.reason, crashed.message], ["player-failed", "furnace-regdump ended with status 3: cannot load the module"]);
  assert.match((await run("kill -9 $$")).message, /ended with SIGKILL/);
  const hung = await run("exec sleep 30", { timeoutMs: 200 });
  assert.deepEqual([hung.reason, hung.message], ["timeout", "furnace-regdump did not end within 200 ms"]);
  const aborted = await run("exec sleep 30", { signal: AbortSignal.abort() });
  assert.deepEqual([aborted.reason, aborted.message], ["timeout", "the run was aborted"]);
  for (const script of [":", "echo '{' > \"$2\""]) {
    const unread = await run(script);
    assert.deepEqual([unread.reason, unread.message], ["player-failed", "furnace-regdump wrote no readable output"], script);
  }
});

test("a log of another chip or clock, with samples or without a fixed tick rate is not supported", async () => {
  const chip = { c64: true, model: "6581", chipClock: CLOCK, restartTicks: 0 };
  const song = { rate: RATE, ticks: 1, ended: false, stopped: false, samples: false, rateChange: false, loops: [], counts: [0, 0], writes: [] };
  const cases = [
    [[], [song], /other than the SID/],
    [[chip, { ...chip, c64: false }], [song], /other than the SID/],
    [[{ ...chip, chipClock: 2_000_000 }], [song], /neither PAL nor NTSC/],
    [[chip, { ...chip, chipClock: 985_248 }], [song], /differs between the chips/],
    [[chip], [song, { ...song, samples: true }], /plays samples/],
    [[chip], [{ ...song, rateChange: true }], /changes its tick rate/],
    [[chip], [{ ...song, ticks: 0, counts: [0] }], /plays no tick/],
  ];
  for (const [systems, subsongs, message] of cases) {
    await withDump({ systems, subsongs }, async (env) => {
      const failure = await capture(build([MELODY]), { env });
      assert.equal(failure.reason, "unsupported-runtime", String(message));
      assert.match(failure.message, message);
    });
  }
});
