// The envelope of `sidsource replica` is that of the chip: a rate counter that has passed the period of a new rate goes on to
// 32768 first, so that the cycles of the writes decide whether an attack starts at once or 33 ms late. The programs and
// scores are written for this test.
import test from "#test/runner";
import assert from "#test/assert";
import { createLibsidplayfpEngine } from "../src/engine/libsidplayfp.js";
import { advanceEnvelope } from "../src/replica/envelope.js";
import { judgeReplica } from "../src/replica/replica.js";
import { parseSidSource } from "../src/sidsource.js";
import { compileSidSourceBytes } from "../src/sidSourceOps.js";
import { sharedEngine } from "./helpers/reconstructRoundTrip.mjs";

/** A PSID with this init and play code at $1000. */
function psid(init, play) {
  const header = new Uint8Array(0x7e), view = new DataView(header.buffer);
  header.set([0x50, 0x53, 0x49, 0x44]);
  [[4, 2], [6, 0x7c], [10, 0x1000], [12, 0x1000 + init.length], [14, 1], [16, 1], [0x76, 0x24]].forEach(([at, value]) => view.setUint16(at, value));
  header.set([0x00, 0x10], 0x7c);
  return Uint8Array.from([...header, ...init, ...play]);
}
const put = (register, value) => [0xa9, value, 0x8d, register, 0xd4];

test("the model follows the envelope that reSIDfp reads back from voice 3", async () => {
  let seed = 7;
  const random = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  const code = [];
  for (let k = 0; k < 250; k += 1) {
    const what = random(3);
    code.push(...(what === 0 ? put(0x13, (random(10) << 4) | random(10)) : what === 1 ? put(0x14, (random(16) << 4) | random(10)) : put(0x12, 0x20 | random(2))));
    // A wait of about 5 * x * y cycles, then the envelope of voice 3 is read and stored where the trace shows it.
    code.push(0xa2, 1 + random(12), 0xa0, 1 + random(255), 0x88, 0xd0, 0xfd, 0xca, 0xd0, 0xf8, 0xad, 0x1c, 0xd4, 0x8d, 0x00, 0xd4);
  }
  const trace = await createLibsidplayfpEngine({ emulation: "residfp" }).trace({ sid: psid([...code, 0x60], [0x60]), seconds: 4 });
  const e = { ctrl: 0, ad: 0, sr: 0, attack: false, level: 0, counter: 0, slow: 0, perStep: 1, at: Math.floor(trace.records[3]) };
  let reads = 0;
  for (let i = 0; i < trace.count; i += 1) {
    const [, register, value, cycle] = trace.records.subarray(4 * i, 4 * i + 4);
    if (register === 0) {
      reads += 1;
      advanceEnvelope(e, cycle - 4);
      assert.ok(Math.abs(e.level - value) <= 1, `read ${reads}: the chip has ${value}, the model ${e.level}`);
    } else if (register >= 18 && register <= 20) {
      advanceEnvelope(e, cycle);
      if (register === 19) e.ad = value;
      else if (register === 20) e.sr = value;
      else { if (value & 1 && !(e.ctrl & 1)) e.attack = true; e.ctrl = value; }
    }
  }
  assert.equal(reads, 250);
});

/**
 * Every 128 calls a note with sustain 9 that releases slowly. It begins with sustain and release 0, whose period of 9 cycles
 * the counter runs on; the new values and the gate follow. With `late` the sustain and release come `LATE_CYCLES` before the
 * gate, so that the counter passes 63, the period of the attack, and the attack begins 33 ms late. The note of the
 * other program then stays 50 levels higher for as long as it releases.
 */
function program(late) {
  const wait = (n) => [0xa2, n, 0xca, 0xd0, 0xfd];
  const init = [...put(0x18, 0x0f), ...put(1, 0x20), 0xa9, 0, 0x8d, 0x00, 0x20, 0x60];
  const note = late ? [...put(6, 0x9e), ...wait(20), ...put(5, 0x20), ...put(4, 0x21)] : [...put(5, 0x20), ...wait(20), ...put(6, 0x9e), ...put(4, 0x21)];
  const stop = [...put(4, 0x20)], clear = [...put(6, 0), ...put(5, 0)];
  const step = (call, code) => [0xc9, call, 0xd0, code.length + 1, ...code, 0x60];
  const play = [0xee, 0x00, 0x20, 0xad, 0x00, 0x20, 0x29, 0x7f, ...step(1, note), ...step(3, stop), ...step(0x70, clear), 0x60];
  return psid(init, play);
}

/** The engine, which plays `delayed` from another start of the C64, so that its envelope counters stand elsewhere. */
const startingElsewhere = (delayed, powerOnDelay) => {
  const engine = sharedEngine();
  return { ...engine, trace: (request) => engine.trace(request.sid === delayed ? { ...request, powerOnDelay } : request), render: (request) => engine.render(request) };
};
const judge = async (original, replica, engine = sharedEngine()) => (await judgeReplica({ bytes: original }, { bytes: replica }, { seconds: 5, engine, audioEngine: sharedEngine(), registersOnly: true })).report;

test("an attack that the later write of the gate makes late is an audible difference of the level", async () => {
  const report = await judge(program(false), program(true));
  assert.equal(report.verdict, "audible", JSON.stringify(report.groups));
  assert.deepEqual([...new Set(report.groups.map((g) => g.class))], ["level"]);
  assert.ok(report.classes.level.seconds > 2, JSON.stringify(report.classes));
});

test("the same program is transparent or identical, also from another start", async () => {
  for (const late of [false, true]) {
    const original = program(late), other = original.slice();
    assert.equal((await judge(original, other)).verdict, "identical");
    for (const powerOnDelay of [8190, 8188, 7000, 5211, 2503]) {
      const report = await judge(original, other, startingElsewhere(other, powerOnDelay));
      assert.notEqual(report.verdict, "audible", `late ${late}, delay ${powerOnDelay}: ${JSON.stringify(report.groups)}`);
    }
  }
});

// Notes with and without a hard restart, long releases and an attack behind a slow one.
const SCORE = `
sidsource: "1.8"
title: "Starts"
tempo: 125
sids: [{ id: sid1, address: "$D400", model: "8580" }]
instruments:
  lead: { waveform: "pulse", pulse_width: 0.5, adsr: [2, 6, 9, 14] }
  bass: { waveform: "saw", adsr: [0, 8, 6, 3], hard_restart: { frames: 0 } }
  kick: { waveform: "tri", adsr: [0, 5, 0, 10] }
voices:
  - { id: 1, instrument: lead, patterns: { a: { length: 1, groove: "C4 - E4 G4" } } }
  - { id: 2, instrument: bass, patterns: { a: { length: 0.5, groove: "C2 - C3 - G2 - C2 C2" } } }
  - { id: 3, instrument: kick, patterns: { a: { length: 1, groove: "C3 C3 C3 C3" } } }
timeline:
  - { section: "Main", bars: 2, layers: { v1: a, v2: a, v3: a } }
`;

test("a score is not audibly different from itself from another start", async () => {
  const original = new Uint8Array(compileSidSourceBytes(parseSidSource(SCORE), { format: "sid" }).bytes), other = original.slice();
  for (const powerOnDelay of [8190, 8188, 7000, 5211, 2503]) {
    const report = await judge(original, other, startingElsewhere(other, powerOnDelay));
    assert.notEqual(report.verdict, "audible", `delay ${powerOnDelay}: ${JSON.stringify(report.groups)}`);
  }
});
