import test from "#test/runner";
import assert from "#test/assert";
import { compareMusical } from "../src/verify/native/compareMusical.ts";
import { NOTE, pair, script } from "./helpers/verifyNativeKit.mjs";

/** A note, then `calls` of the given writes in call 2 and two calls without writes. */
const at2 = (writes, note = NOTE) => script([[], note, writes, [], []]);
const compare = (a, b, options, alignment = 0) => compareMusical([pair(a, b, alignment)], options);
const status = (a, b, note) => compare(at2(a, note), at2(b, note)).status;

test("section 4: equal executions pass, one compared item for each voice and call", () => {
  const result = compare(at2([]), at2([]));
  assert.deepEqual([result.status, result.compared, result.restartDifferences], ["PASS", 12, 0]);
  assert.deepEqual(result.tolerances, { cents: 5, frequencyUnits: 1, pulse: 8, cutoff: 4, restartCalls: 3 });
});

test("section 4: writes in another order and repeated writes leave the musical state equal", () => {
  assert.equal(compare(at2([[0, 1], [1, 2]]), at2([[1, 2], [0, 1], [0, 1]])).status, "PASS");
});

test("section 4: frequency within 5 cents or one unit", () => {
  // $2000 is 8192; 5 cents are 23.7 units.
  assert.equal(status([[0, 23]], []), "PASS");
  assert.equal(status([[0, 24]], []), "FAIL");
  const low = [[4, 0x11]];
  const at = (value) => compare(script([[], low, [[0, value]]]), script([[], low, [[0, 100]]])).status;
  assert.equal(at(101), "PASS");
  assert.equal(at(102), "FAIL");
});

test("section 4 and V25: frequency counts with a waveform, a clear test bit, or for a sync or ring source", () => {
  const voice3 = (control) => [...NOTE, [18, control]];
  assert.equal(status([[14, 9]], [], NOTE), "PASS");
  assert.equal(status([[14, 9]], [], voice3(0x21)), "FAIL");
  assert.equal(status([[14, 9]], [], voice3(0x29)), "PASS");
  // Voice 3 is the sync source of voice 1, voice 1 the ring source of voice 2.
  assert.equal(status([[14, 9]], [], [...NOTE, [4, 0x43]]), "FAIL");
  assert.equal(status([[0, 99]], [], [[11, 0x15]]), "FAIL");
  assert.equal(status([[0, 99]], [], [[11, 0x11]]), "PASS");
});

test("section 4: pulse width within 8 units, with the pulse waveform only", () => {
  assert.equal(status([[2, 8]], []), "PASS");
  assert.equal(status([[2, 9]], []), "FAIL");
  assert.equal(status([[2, 9]], [], [[4, 0x21]]), "PASS");
});

test("section 4: cutoff within 4 units, with a routed voice only", () => {
  const routed = [...NOTE, [23, 0x01]];
  assert.equal(status([[21, 4]], [], routed), "PASS");
  assert.equal(status([[21, 5]], [], routed), "FAIL");
  assert.equal(status([[22, 90]], [], NOTE), "PASS");
});

test("V20 and section 4: gate, waveform, envelope, resonance and volume are exact", () => {
  for (const write of [[4, 0x40], [4, 0x21], [4, 0x45], [5, 0x23], [6, 0xa8], [23, 0x08], [24, 14], [24, 0x1f]]) {
    const result = compare(at2([write]), at2([]));
    assert.equal(result.status, "FAIL", String(write));
    assert.equal(result.firstDivergence.call, 2);
    assert.equal(result.firstDivergence.register, write[0]);
  }
});

test("V21: differences in the hard restart windows of both players are counted, the gate is not excused", () => {
  const off = [[4, 0x40]], on = [[4, 0x41]];
  const reference = () => script([[], NOTE, off, [], on, []]);
  const candidate = (edit) => script([[], NOTE, [...off, ...edit], [], [[5, 0x22], [6, 0xa9], [0, 0], [1, 0x20], [4, 0x41]], []]);
  const edit = [[4, 0x08], [5, 0], [6, 0], [1, 0x30], [2, 7]];
  const windows = (a, b) => ({ restartWindows: { reference: () => a, candidate: () => b } });
  const inside = compare(reference(), candidate(edit), windows(2, 2));
  assert.equal(inside.status, "PASS");
  // Waveform, attack and decay, sustain and release, and frequency in each of the calls 2 and 3.
  assert.equal(inside.restartDifferences, 8);
  assert.equal(compare(reference(), candidate(edit), windows(2, 1)).status, "FAIL");
  assert.equal(compare(reference(), candidate(edit), windows(2, 0)).status, "FAIL");
  assert.equal(compare(reference(), candidate(edit)).status, "FAIL");
  assert.equal(compare(reference(), candidate([[4, 0x41]]), windows(2, 2)).status, "FAIL");
  assert.throws(() => compare(reference(), reference(), windows(4, 4)));
});

test("V22: repeated changes of a gate bit, a test bit or the volume in one call are compared in sequence", () => {
  // The state at the end of the call is equal in every case.
  assert.equal(status([[4, 0x40], [4, 0x41]], []), "FAIL");
  assert.equal(status([[4, 0x40], [4, 0x41]], [[4, 0x40], [4, 0x41]]), "PASS");
  assert.equal(status([[4, 0x49], [4, 0x41]], []), "FAIL");
  assert.equal(status([[24, 3], [24, 15]], []), "FAIL");
  assert.equal(status([[24, 3], [24, 15]], [[24, 4], [24, 15]]), "FAIL");
  assert.equal(status([[5, 3], [5, 0x22]], []), "PASS");
});

test("V35: alignment, and a gate-on in the lead-in", () => {
  const reference = () => script([[], NOTE, [[0, 50]], []]);
  const late = (lead) => script([[], ...lead, NOTE, [[0, 50]], []]);
  assert.equal(compare(reference(), late([[], []]), {}, 2).status, "PASS");
  assert.equal(compare(late([[], []]), reference(), {}, -2).status, "PASS");
  const gate = compare(reference(), late([[[11, 0x11]], [[11, 0x10]]]), {}, 2);
  assert.equal(gate.status, "FAIL");
  assert.equal(gate.firstDivergence.kind, "extra-write");
});

test("V24, V44 and V04: clock, empty comparisons and failed runs", () => {
  assert.equal(compare(at2([]), script([[], NOTE], { cyclesPerCall: 100 })).status, "FAIL");
  const empty = compare(script([[], []]), script([[], []]));
  assert.deepEqual([empty.status, empty.reason, empty.compared], ["INCONCLUSIVE", "empty-comparison", 0]);
  const failed = compare(at2([]), script([[], NOTE], { failure: { reason: "unsupported-runtime", message: "m", call: 2 } }));
  assert.deepEqual([failed.status, failed.reason], ["INCONCLUSIVE", "unsupported-runtime"]);
});

// V26. `NOTE` gates voice 1 only, so voices 2 and 3 are idle. `first` writes in the calls before the first note.

/** `first` in call 1, the note in call 3 and a call without writes after it. */
const before = (first, note = NOTE) => script([[], first, [], note, []]);
const idle = (a, b, note) => compare(before(a, note), before(b, note));
const outcome = (result) => [result.status, result.idleDifferences];
const at = (result) => [result.status, result.firstDivergence?.call, result.firstDivergence?.register];

test("V26: the registers of a voice are not compared before its first gate-on", () => {
  // Waveform, attack and decay, sustain and release in the calls 1 to 4; frequency and pulse width with a pulse waveform.
  assert.deepEqual(outcome(idle([[11, 0x20], [12, 0x0f], [13, 1]], [])), ["PASS", 12]);
  assert.deepEqual(outcome(idle([[11, 0x40], [7, 99], [9, 99]], [[11, 0x40]])), ["PASS", 8]);
  for (const write of [[11, 0x08], [11, 0x04], [23, 0x02]]) assert.equal(idle([write], []).status, "PASS", String(write));
  // A test bit raised and lowered in one call.
  assert.deepEqual(outcome(idle([[11, 8], [11, 0]], [])), ["PASS", 1]);
});

test("V26: the gate bit of an idle voice is compared", () => {
  // Raised and lowered within a call, so the voice is gated from that call on.
  assert.deepEqual(at(idle([[11, 0x11], [11, 0x10], [11, 0]], [])), ["FAIL", 1, 11]);
});

test("V26: the first note of a voice is compared in its first call", () => {
  const second = (writes) => script([[], NOTE, [], [...writes, [11, 0x21]], []]);
  for (const [register, value] of [[7, 99], [12, 0x11], [13, 0x11]]) {
    const result = compare(second([[register, value]]), second([]));
    assert.deepEqual([result.status, result.firstDivergence.call, result.firstDivergence.voice], ["FAIL", 3, 2], String(register));
  }
  assert.deepEqual(at(compare(second([]), script([[], NOTE, [], [[11, 0x41]], []]))), ["FAIL", 3, 11]);
});

test("V26: a first gate-on that one side does not have is found", () => {
  const gated = script([[], NOTE, [[11, 0x11]], []]);
  const silent = script([[], NOTE, [[11, 0x10]], []]);
  for (const [a, b] of [[gated, silent], [silent, gated]]) assert.deepEqual(at(compare(a, b)), ["FAIL", 2, 11]);
  // The other registers are compared from the gate-on of either side.
  const result = compare(script([[], NOTE, [[11, 0x11]], []]), script([[], NOTE, [[11, 0x11], [12, 5]], []]));
  assert.deepEqual(at(result), ["FAIL", 2, 12]);
});

test("V26: a voice stays compared after its release", () => {
  const release = (writes) => script([[], NOTE, [[4, 0x40]], writes, []]);
  for (const write of [[0, 99], [5, 0], [4, 0x20]]) assert.deepEqual(at(compare(release([write]), release([]))), ["FAIL", 3, write[0]]);
});

test("V26: a voice that was gated in init is not idle", () => {
  const raised = (writes) => script([[[11, 0x11], [11, 0x10]], NOTE, writes, []]);
  assert.deepEqual(at(compare(raised([[12, 5]]), raised([]))), ["FAIL", 2, 12]);
});

test("V26 and V25: an idle voice that syncs or ring modulates a compared voice is compared", () => {
  // Voice 3 is the source of voice 1.
  for (const control of [0x43, 0x45]) assert.deepEqual(at(idle([[14, 9]], [], [...NOTE, [4, control]])), ["FAIL", 3, 14], String(control));
  assert.equal(idle([[14, 9]], [], NOTE).status, "PASS");
  // Voice 2 is the source of voice 1 only through voice 3, which it syncs.
  const chain = (three) => idle([[7, 9]], [], [[18, three], [4, 0x43]]);
  assert.deepEqual(at(chain(0x02)), ["FAIL", 3, 7]);
  assert.equal(chain(0x00).status, "PASS");
  // Voice 3 is the source of voice 2, which is idle and syncs nothing.
  assert.equal(idle([[14, 9]], [], [...NOTE, [11, 0x02]]).status, "PASS");
});

test("V26: resonance counts with a routed voice only, routing with a compared voice", () => {
  assert.deepEqual(outcome(compare(at2([[23, 0x10]]), at2([]))), ["PASS", 3]);
  assert.equal(compare(at2([[23, 0x11]]), at2([[23, 0x01]])).status, "FAIL");
  assert.equal(status([[23, 0x10]], [], [...NOTE, [23, 0x04]]), "FAIL");
  // Routing of voice 1 after its note, and of the external input, which no gate-on makes audible.
  assert.equal(status([[23, 0x01]], []), "FAIL");
  assert.deepEqual(at(idle([[23, 0x08]], [])), ["FAIL", 1, 23]);
});

test("V26: volume and filter mode before the first gate-on of a SID, with at most one change on each side", () => {
  for (const value of [15, 0x1f, 0x80]) assert.equal(idle([[24, value]], []).status, "PASS", String(value));
  assert.deepEqual(outcome(idle([[24, 7]], [[24, 9]])), ["PASS", 2]);
  // Repeating the value is no change.
  assert.equal(idle([[24, 7], [24, 7]], []).status, "PASS");
  // Two changes on either side, in one call or in two, are compared from the first of them.
  assert.deepEqual(at(idle([[24, 7], [24, 9]], [])), ["FAIL", 1, 24]);
  assert.deepEqual(at(idle([], [[24, 7], [24, 9]])), ["FAIL", 1, 24]);
  const samples = (second) => script([[], [[24, 7]], [], [[24, second]], [], NOTE, []]);
  assert.deepEqual(at(compare(samples(9), samples(10))), ["FAIL", 3, 24]);
  assert.deepEqual(at(compare(samples(7), script([[], [[24, 8]], [], [], [], NOTE, []]))), ["PASS", undefined, undefined]);
  // From the call of the gate-on the volume is compared.
  const note = (volume) => script([[], [], [...NOTE.slice(1), [24, volume]], []]);
  assert.deepEqual(at(compare(note(15), note(14))), ["FAIL", 2, 24]);
  // A gate-on of voice 1 does not end the exemption of a second SID.
  const two = { sidAddresses: [0xd400, 0xd420] };
  const second = (volume, gate) => script([[], [[24, volume, 10, 1]], NOTE, gate, []], two);
  assert.deepEqual(outcome(compare(second(15, []), second(14, []))), ["PASS", 4]);
  const gate = [[4, 0x11, 10, 1]];
  assert.deepEqual(at(compare(second(15, gate), second(14, gate))), ["FAIL", 3, 24]);
});

test("V26 and V41: the range reaches one period of both loops from a first gate-on inside the loop", () => {
  // Voice 1 is first gated in call 2. Loops of 4 and 6 calls give a range of 12 calls, and of 13 from that gate-on.
  const gate = [[4, 0x11], [4, 0x10]];
  const song = (period) => script([[], ...Array.from({ length: period }, (_, n) => (n % 2 ? gate : []))], { loop: { start: 1, period } });
  const result = compare(song(4), song(6));
  assert.deepEqual([result.status, result.subtunes[0].horizon.calls, result.compared], ["PASS", 12, 39]);
});
