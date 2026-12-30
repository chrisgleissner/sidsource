import test from "#test/runner";
import assert from "#test/assert";
import { compareRegister } from "../src/verify/native/compareRegister.ts";
import { decideHorizon } from "../src/verify/native/horizon.ts";
import { pair, run, script } from "./helpers/verifyNativeKit.mjs";

/** Voice 1 takes a new note every `a` calls of a loop, voice 2 every `b` calls: two loops of different length. */
const voices = (a, b) => run("  lda #0\n  sta $02\n  sta $03\n  rts", `
  ldx $02
  inx
  cpx #${a}
  bne one
  ldx #0
  lda #$20
  sta $d404
  lda #$21
  sta $d404
one:
  stx $02
  stx $d400
  ldx $03
  inx
  cpx #${b}
  bne two
  ldx #0
two:
  stx $03
  stx $d407
  rts`);

/** An execution of an introduction and a loop, with a gate-on at the start of each pass. */
function looped(start, period) {
  const calls = [[]];
  for (let n = 1; n < start + period; n++) calls.push([[0, n], ...(n === start ? [[4, 0x20], [4, 0x21]] : [])]);
  return script(calls, { loop: { start, period } });
}

test("V41: voices with loops of different length repeat together after their common multiple", () => {
  const execution = voices(3, 4);
  assert.equal(execution.loop.period, 12);
  const horizon = decideHorizon(execution, voices(3, 4), 0);
  assert.deepEqual([horizon.complete, horizon.basis, horizon.loopCalls], [true, "recurrence", 12]);
  assert.ok(horizon.calls >= horizon.loopStart + 2 * 12 - 1);
});

test("V41: the range covers the later loop start plus the common multiple of both periods", () => {
  const horizon = decideHorizon(looped(5, 6), looped(9, 4), 0);
  assert.deepEqual(horizon, { complete: true, basis: "recurrence", calls: 20, seconds: (20 * 19_656) / 985_248, loopStart: 9, loopCalls: 12 });
  // The candidate starts 3 calls later, so its loop starts at call 6 of the reference; two passes of 6 still end at call 16.
  assert.deepEqual([decideHorizon(looped(5, 6), looped(9, 4), 3).loopStart, decideHorizon(looped(5, 6), looped(9, 4), 3).calls], [6, 17]);
  assert.equal(decideHorizon(looped(5, 6), looped(9, 4), -2).loopStart, 11);
});

test("V42: a common multiple beyond the limit leaves a limited horizon", () => {
  const two = decideHorizon(looped(1, 7), looped(1, 11), 0, 40);
  assert.deepEqual([two.complete, two.basis, two.calls], [false, "two-passes", 40]);
  const none = decideHorizon(looped(1, 30), looped(1, 31), 0, 40);
  assert.deepEqual([none.complete, none.basis, none.calls], [false, "limit", 40]);
});

test("V42 and V43: slowly drifting state gives two-passes, which proves nothing about later calls", () => {
  // Notes repeat every 8 calls, while a counter that never repeats within the run moves the cutoff from call 3,072.
  const drifting = (page) => run("  lda #0\n  sta $02\n  sta $03\n  rts", `
  inc $02
  bne a
  inc $03
a:
  lda $02
  and #7
  sta $d400
  bne b
  lda #$20
  sta $d404
  lda #$21
  sta $d404
b:
  ldx $03
  cpx #${page}
  bne c
  sta $d416
c:
  rts`, {}, { maxCalls: 5000 });
  const reference = drifting(200), candidate = drifting(12);
  const short = compareRegister([pair(reference, candidate)], { limitCalls: 2000 });
  assert.equal(short.status, "PASS");
  assert.deepEqual([short.subtunes[0].horizon.complete, short.subtunes[0].horizon.basis, short.subtunes[0].horizon.calls], [false, "two-passes", 2000]);
  const long = compareRegister([pair(reference, candidate)], { limitCalls: 5000 });
  assert.equal(long.status, "FAIL");
  assert.equal(long.firstDivergence.tolerance.call, 3072);
});

test("V43: the default limit is 90,000 calls, and 90,000 calls of a player that never repeats are compared", () => {
  const counter = () => run("  lda #0\n  sta $02\n  sta $03\n  sta $04\n  rts", `
  inc $02
  bne a
  inc $03
  bne a
  inc $04
a:
  ldx #24
b:
  lda $02
  eor table,x
  sta $d400,x
  dex
  bpl b
  lda #$20
  sta $d404
  lda #$21
  sta $d404
  rts
table:
  .byte 1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25`);
  const started = Date.now();
  const reference = counter();
  const captured = Date.now();
  const candidate = counter();
  const compareStart = Date.now();
  const result = compareRegister([pair(reference, candidate)]);
  console.log(`# 90,000 calls: capture ${captured - started} ms, register comparison ${Date.now() - compareStart} ms`);
  assert.equal(result.status, "PASS");
  assert.equal(result.subtunes[0].horizon.calls, 90_000);
  assert.equal(result.subtunes[0].horizon.complete, false);
});
