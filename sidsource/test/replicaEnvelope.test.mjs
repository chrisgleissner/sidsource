// A rate counter that has passed the period of a new rate goes on to 32768 first, so that the cycles of the writes decide
// whether an attack or release starts at once or 33 ms late. `sidsource replica` lists the starts that are late in one file
// only, outside its score and verdict. The programs and scores are written for this test.
import test from "#test/runner";
import assert from "#test/assert";
import { createLibsidplayfpEngine } from "../src/engine/libsidplayfp.js";
import { formatReplica, judgeReplica } from "../src/replica/replica.js";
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

/**
 * Every 128 calls a note with sustain 9 that releases slowly. It begins with sustain and release 0, whose period of 9 cycles
 * the counter runs on; the new values and the gate follow. With `late` the sustain and release come `LATE_CYCLES` before the
 * gate, so that the counter passes 63, the period of the attack, and the attack begins 33 ms late. The note of the
 * other program then stays 50 levels higher for as long as it releases.
 */
function program(late, cycles = 20) {
  const wait = (n) => [0xa2, n, 0xca, 0xd0, 0xfd];
  const init = [...put(0x18, 0x0f), ...put(1, 0x20), 0xa9, 0, 0x8d, 0x00, 0x20, 0x60];
  const note = late ? [...put(6, 0x9e), ...wait(cycles), ...put(5, 0x20), ...put(4, 0x21)] : [...put(5, 0x20), ...wait(20), ...put(6, 0x9e), ...put(4, 0x21)];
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

/**
 * A note with sustain 9 and a fast release. The decay is set to a slow rate and back around the gate that goes off. With
 * `late` the slow decay comes before that gate, so that the counter has passed 9, the period of the release.
 */
function releaseProgram(late) {
  const wait = (n) => [0xa2, n, 0xca, 0xd0, 0xfd];
  const init = [...put(0x18, 0x0f), ...put(1, 0x20), ...put(5, 0x20), ...put(6, 0x90), 0xa9, 0, 0x8d, 0x00, 0x20, 0x60];
  const slow = put(5, 0x29), off = put(4, 0x20);
  const stop = [...(late ? [...slow, ...wait(20), ...off] : [...off, ...wait(20), ...slow]), ...wait(20), ...put(5, 0x20)];
  const step = (call, code) => [0xc9, call, 0xd0, code.length + 1, ...code, 0x60];
  const play = [0xee, 0x00, 0x20, 0xad, 0x00, 0x20, 0x29, 0x7f, ...step(1, put(4, 0x21)), ...step(0x20, stop), 0x60];
  return psid(init, play);
}

for (const [kind, make] of [["attack", program], ["release", releaseProgram]]) {
  test(`a late ${kind} is listed with time and size and does not count`, async () => {
    for (const [original, replica, side] of [[make(false), make(true), "replica"], [make(true), make(false), "original"]]) {
      const report = await judge(original, replica);
      assert.equal(report.verdict, "transparent", JSON.stringify(report.groups));
      assert.equal(report.score, 100);
      assert.deepEqual(report.groups, []);
      assert.ok(report.envelopeStarts, "the report has envelope starts");
      const { note, starts } = report.envelopeStarts;
      assert.match(note, /not part of the score or the verdict/);
      assert.ok(starts.length >= 2 && starts.every((s) => s.kind === kind && s.voice === 1 && s.certain), JSON.stringify(starts));
      // The first note of the program is in call 1, and its gate goes off in call ${kind === "attack" ? 3 : 32}.
      assert.ok(Math.abs(starts[0].time - (kind === "attack" ? 0 : 0.62)) < 0.05, JSON.stringify(starts[0]));
      assert.ok(Math.abs(starts[0].milliseconds - 33) < 2, JSON.stringify(starts[0]));
      assert.equal(starts[0].level, kind === "attack" ? 0 : 0x99);
      assert.equal(side === "replica" ? starts[0].originalLate : starts[0].replicaLate, 0);
      assert.match(formatReplica(report), new RegExp(`not part of the score or the verdict.*\\n  ${kind} voice 1 at .* s: late in the ${side} by 3\\d`));
    }
  });
}

test("a start that depends on the start value of the counter is named as not certain", async () => {
  const report = await judge(program(false), program(true, 9));
  const [first] = report.envelopeStarts.starts;
  assert.equal(first.certain, false, JSON.stringify(first));
  assert.ok(first.replicaLate > 0 && first.replicaLate < first.of, JSON.stringify(first));
  assert.match(formatReplica(report), /depends on the unknown start value of the envelope counter, not certain/);
});

test("the same program is identical without envelope starts, and not audible from another start", async () => {
  for (const original of [program(false), program(true), program(true, 9), releaseProgram(true)]) {
    const other = original.slice(), same = await judge(original, other);
    assert.equal(same.verdict, "identical");
    assert.equal(same.envelopeStarts, undefined);
    assert.doesNotMatch(formatReplica(same), /Envelope starts/);
    for (const powerOnDelay of [8190, 8188, 7000, 5211, 2503]) {
      const report = await judge(original, other, startingElsewhere(other, powerOnDelay));
      assert.notEqual(report.verdict, "audible", `delay ${powerOnDelay}: ${JSON.stringify(report.groups)}`);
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

test("attacks that are late in both files by about half a round of the counter are not listed", async () => {
  // Release 15 has a period of 31251 cycles, so that the counter can stand anywhere at the next gate. Both attacks wait
  // about 17 ms, and the code before the gate makes one 200 cycles later than the other.
  const halfway = (loops) => {
    const init = [...put(0x18, 0x0f), ...put(1, 0x20), ...put(5, 0x22), ...put(6, 0xaf), 0xa9, 0, 0x8d, 0x00, 0x20, 0x60];
    const step = (call, code) => [0xc9, call, 0xd0, code.length + 1, ...code, 0x60];
    const play = [0xee, 0x00, 0x20, 0xad, 0x00, 0x20, 0x29, 0x1f, ...step(0x10, put(4, 0x20)), ...step(0x14, [0xa2, loops, 0xca, 0xd0, 0xfd, ...put(4, 0x21)]), 0x60];
    return psid(init, play);
  };
  for (const [a, b] of [[20, 60], [30, 70], [45, 65], [10, 90], [2, 40]]) assert.equal((await judge(halfway(a), halfway(b))).envelopeStarts, undefined, `${a}, ${b}`);
});
