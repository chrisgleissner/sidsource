import test from "#test/runner";
import assert from "#test/assert";
import { compareRegister } from "../src/verify/native/compareRegister.ts";
import { NOTE, PERIOD, pair, run, script } from "./helpers/verifyNativeKit.mjs";

/** Init, a note in call 1 and a change of frequency in each of the calls 2 to 5. */
const song = () => [[[24, 0]], NOTE, [[0, 1]], [[0, 2]], [[0, 3]], [[0, 4]]];
const changed = (edit) => {
  const calls = song().map((call) => call.map((w) => [...w]));
  edit(calls);
  return script(calls);
};
const compare = (candidate, alignment = 0, options) => compareRegister([pair(script(song()), candidate, alignment)], options);

test("V30: equal executions reach the level cycle", () => {
  const result = compare(script(song()));
  assert.equal(result.status, "PASS");
  assert.equal(result.level, "cycle");
  assert.equal(result.compared, 13);
  assert.deepEqual(result.firstDivergence, {});
  assert.equal(result.subtunes[0].horizon.basis, "limit");
  assert.equal(result.subtunes[0].horizon.calls, 5);
});

test("V30 and V32: other cycles reach the level call, with the first divergence of cycle", () => {
  const result = compare(changed((c) => { c[3][0][2] = 40; }));
  assert.equal(result.level, "call");
  assert.deepEqual(result.firstDivergence.cycle, {
    subtune: 1, call: 3, cycle: { reference: 3 * PERIOD + 10, candidate: 3 * PERIOD + 40 }, seconds: (3 * PERIOD + 10) / 985_248,
    sid: 1, voice: 1, register: 0, kind: "timing",
  });
});

test("V31: repeated writes are removed for the level tolerance and counted for each side", () => {
  // Three writes of the song set a register to the value it already has.
  const result = compare(changed((c) => { c[2].push([0, 1], [4, 0x41]); }));
  assert.equal(result.level, "tolerance");
  assert.equal(result.firstDivergence.call.kind, "extra-write");
  assert.deepEqual(result.removedRepeats, { reference: 3, candidate: 5 });
  assert.equal(result.limits.cycles, 2000);
});

test("section 5: a distance from the call start that differs by more than 2,000 cycles is no level", () => {
  const near = compare(changed((c) => { c[2][0][2] = 2010; }));
  assert.equal(near.level, "call");
  assert.equal(compare(changed((c) => { c[2][0][2] = 2010; c[3].push([0, 2]); })).level, "tolerance");
  const far = compare(changed((c) => { c[2][0][2] = 2011; c[3].push([0, 2]); }));
  assert.equal(far.status, "FAIL");
  assert.equal(far.level, "none");
  assert.equal(far.firstDivergence.tolerance.kind, "timing");
});

test("section 5: the order of control and envelope writes of a voice counts, the order of other registers does not", () => {
  const swap = (i, j) => changed((c) => { [c[1][i][0], c[1][j][0]] = [c[1][j][0], c[1][i][0]]; [c[1][i][1], c[1][j][1]] = [c[1][j][1], c[1][i][1]]; });
  const frequency = compare(swap(3, 4));
  assert.equal(frequency.level, "tolerance");
  assert.equal(frequency.firstDivergence.call.kind, "order");
  const envelope = compare(swap(1, 7));
  assert.equal(envelope.status, "FAIL");
  assert.equal(envelope.firstDivergence.tolerance.kind, "order");
});

test("V03 and V32: a wrong value, a missing write and an extra write", () => {
  const value = compare(changed((c) => { c[4][0][1] = 9; }));
  assert.equal(value.status, "FAIL");
  assert.equal(value.firstDivergence.tolerance.kind, "value");
  assert.deepEqual([value.firstDivergence.call.call, value.firstDivergence.call.expected, value.firstDivergence.call.observed], [4, 3, 9]);
  assert.equal(compare(changed((c) => { c[4].length = 0; })).firstDivergence.tolerance.kind, "missing-write");
  assert.equal(compare(changed((c) => { c[4].push([1, 7]); })).firstDivergence.tolerance.kind, "extra-write");
});

test("V33 and V35: positive and negative alignment, with the lead-in examined", () => {
  const late = changed((c) => { c.splice(1, 0, [], [[5, 0x22]]); });
  const positive = compare(late, 2);
  assert.equal(positive.status, "PASS");
  assert.equal(positive.level, "call");
  assert.equal(positive.subtunes[0].alignment, 2);
  const negative = compareRegister([pair(late, script(song()), -2)]);
  assert.equal(negative.level, "call");
  assert.equal(compare(late, 0).status, "FAIL");
  const gate = compare(changed((c) => { c.splice(1, 0, [[11, 0x11]], [[11, 0x10]]); }), 2);
  assert.equal(gate.status, "FAIL");
  assert.equal(gate.firstDivergence.call.kind, "extra-write");
  // A register that the lead-in leaves different is found although no aligned call writes it.
  const left = compare(changed((c) => { c.splice(1, 0, [[23, 1]]); }), 1);
  assert.equal(left.status, "FAIL");
  assert.equal(left.firstDivergence.call.register, 23);
  assert.throws(() => compare(late, 65));
});

test("V34: a drift is a difference", () => {
  assert.equal(compare(changed((c) => { c.splice(3, 0, []); })).status, "FAIL");
});

test("V44: a subtune without a gate is compared; one without a write after init is silent", () => {
  const gateless = (value = 2) => script([[[24, 15]], [[24, 1]], [[24, value]]]);
  const empty = compareRegister([pair(script([[], [], []]), script([[], [], []]))]);
  assert.deepEqual([empty.status, empty.reason, empty.compared, empty.subtunes[0].silent], ["INCONCLUSIVE", "empty-comparison", 0, true]);
  const only = compareRegister([pair(gateless(), gateless())]);
  assert.deepEqual([only.status, only.level, only.compared, only.subtunes[0].silent], ["PASS", "cycle", 3, undefined]);
  const differs = compareRegister([pair(script(song()), script(song())), pair(gateless(), gateless(3), 0, 2)]);
  assert.deepEqual([differs.status, differs.firstDivergence.call.subtune], ["FAIL", 2]);
  const late = script([[[24, 15]], [[24, 1, 500]], [[24, 2]]]);
  const level = compareRegister([pair(script(song()), script(song())), pair(gateless(), late, 0, 2)]);
  assert.deepEqual([level.status, level.level], ["PASS", "call"]);
  const quiet = () => script([[[24, 15]], [], []]);
  assert.equal(compareRegister([pair(quiet(), quiet())]).subtunes[0].silent, true);
  assert.equal(compareRegister([pair(gateless(), script([[[24, 15]], [[4, 0x21]], []]))]).status, "FAIL");
  assert.equal(compareRegister([]).status, "INCONCLUSIVE");
});

test("V40: a subtune that was not compared makes the result INCONCLUSIVE", () => {
  const result = compareRegister([pair(script(song()), script(song())), { index: 2, alignment: 0, reason: "no-adapter" }]);
  assert.deepEqual([result.status, result.reason], ["INCONCLUSIVE", "no-adapter"]);
});

test("V04 and V06: a run that stopped early is FAIL only when it showed a difference", () => {
  const stopped = (calls) => script(calls, { failure: { reason: "player-failed", message: "jam", call: calls.length } });
  const equal = compare(stopped(song().slice(0, 4)));
  assert.deepEqual([equal.status, equal.reason, equal.level], ["INCONCLUSIVE", "player-failed", "none"]);
  const different = song().slice(0, 4);
  different[2] = [[0, 99]];
  assert.equal(compare(stopped(different)).status, "FAIL");
});

test("V24: another clock or call rate is a FAIL; other SID models are environment-mismatch", () => {
  assert.equal(compare(script(song(), { clock: "NTSC" })).status, "FAIL");
  assert.equal(compare(script(song(), { cyclesPerCall: 9828 })).status, "FAIL");
  const models = compareRegister([pair(script(song(), { sidModels: ["6581"] }), script(song(), { sidModels: ["8580"] }))]);
  assert.deepEqual([models.status, models.reason], ["INCONCLUSIVE", "environment-mismatch"]);
});

test("a difference three minutes into a song is found", () => {
  // A frame counter drives a loop of 10,000 calls; the candidate plays another note from call 9,000.
  const player = (from) => run("  lda #0\n  sta $02\n  sta $03\n  lda #$21\n  sta $d404\n  rts", `
  inc $02
  bne a
  inc $03
a:
  lda $03
  cmp #$27
  bne b
  lda $02
  cmp #$10
  bne b
  lda #0
  sta $02
  sta $03
b:
  lda $03
  cmp #>${from}
  bcc low
  bne high
  lda $02
  cmp #<${from}
  bcc low
high:
  lda #2
  sta $d400
  rts
low:
  lda #1
  sta $d400
  rts`);
  const reference = player(9500), candidate = player(9000);
  const result = compareRegister([pair(reference, candidate)]);
  assert.equal(result.status, "FAIL");
  assert.equal(result.firstDivergence.tolerance.call, 9000);
  assert.ok(result.firstDivergence.tolerance.seconds > 179);
  const control = compareRegister([pair(reference, player(9500))]);
  assert.deepEqual([control.status, control.level, control.subtunes[0].horizon.complete], ["PASS", "cycle", true]);
});
