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
  for (const write of [[4, 0x40], [4, 0x21], [4, 0x45], [5, 0x23], [6, 0xa8], [23, 0x10], [24, 14], [24, 0x1f]]) {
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
