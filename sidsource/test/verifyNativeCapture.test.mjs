import test from "#test/runner";
import assert from "#test/assert";
import { availableCalls, callWrites } from "../src/verify/native/execution.ts";
import { PERIOD, run } from "./helpers/verifyNativeKit.mjs";

const writes = (execution, call) => {
  const { from, to, shift } = callWrites(execution, call);
  const list = [];
  for (let i = from; i < to; i++) list.push([execution.sid[i], execution.register[i], execution.value[i], execution.cycle[i] + shift]);
  return list;
};

test("section 5: writes carry the cycle from the init entry, repeats are kept, calls follow the call grid", () => {
  const e = run("  lda #$0f\n  sta $d418\n  sta $d418\n  rts", "  lda #$21\n  sta $d404\n  rts", {}, { maxCalls: 3 });
  // jmp (3), lda (2), sta (4): the store happens on cycle 8, counted from 0.
  assert.deepEqual(writes(e, 0), [[0, 24, 15, 8], [0, 24, 15, 12]]);
  assert.deepEqual(writes(e, 1), [[0, 4, 0x21, PERIOD + 8]]);
  assert.deepEqual(writes(e, 2), [[0, 4, 0x21, 2 * PERIOD + 8]]);
  assert.equal(e.failure, undefined);
});

test("section 5: several SIDs and the mirrors of the first SID", () => {
  const e = run("  rts", "  lda #1\n  sta $d420\n  lda #2\n  sta $d500\n  lda #3\n  sta $de01\n  sta $d41d\n  rts",
    { sidAddresses: [0xd400, 0xd420, 0xde00] }, { maxCalls: 1 });
  assert.deepEqual(writes(e, 1).map((w) => w.slice(0, 3)), [[1, 0, 1], [0, 0, 2], [2, 1, 3]]);
});

test("banking: data under BASIC and KERNAL with $01 = $35, and RAM under I/O", () => {
  const play = `
  lda #$35
  sta $01
  lda $a000
  sta $d400
  lda $e000
  sta $d401
  lda #$34
  sta $01
  lda $d400
  sta $03
  lda #$35
  sta $01
  lda $03
  sta $d402
  rts`;
  const e = run("  rts", play, { memory: [
    { address: 0xa000, data: Uint8Array.of(11) }, { address: 0xe000, data: Uint8Array.of(12) }, { address: 0xd400, data: Uint8Array.of(13) },
  ] }, { maxCalls: 2 });
  assert.equal(e.failure, undefined);
  // The writes to the SID leave the RAM below $D400 unchanged.
  assert.deepEqual(writes(e, 2).map((w) => w[2]), [11, 12, 13]);
});

test("V41: recurrence gives the loop start and period, and every later call", () => {
  // Values 1 to 12, then a loop of 6 to 12. The flags after the reload differ, so the state first repeats at call 8.
  const e = run("  lda #0\n  sta $02\n  rts", `
  inc $02
  lda $02
  cmp #13
  bne store
  lda #6
  sta $02
store:
  sta $d400
  rts`);
  assert.deepEqual(e.loop, { start: 8, period: 7 });
  assert.equal(availableCalls(e), Infinity);
  assert.ok(e.calls < 20);
  for (const [call, value] of [[1, 1], [5, 5], [6, 6], [12, 12], [13, 6], [1000, 6 + ((1000 - 6) % 7)]]) {
    assert.deepEqual(writes(e, call).map((w) => w[2]), [value], `call ${call}`);
  }
  // Call 1000 repeats call 13, the one with the reload.
  assert.equal(writes(e, 1000)[0][3] - 1000 * PERIOD, writes(e, 13)[0][3] - 13 * PERIOD);
});

test("V41: state on the stack page, in a CPU register and in a SID register is part of the machine state", () => {
  assert.equal(run("  rts", "  inc $0180\n  lda $0180\n  and #15\n  sta $0180\n  rts").loop.period, 16);
  assert.equal(run("  rts", "  inx\n  cpx #9\n  bne done\n  ldx #0\ndone:\n  rts").loop.period, 9);
  // The bytes below the stack pointer keep what was pushed.
  assert.equal(run("  rts", "  inx\n  txa\n  and #3\n  pha\n  pla\n  rts", {}, { maxCalls: 600 }).loop.period, 256);
});

test("V41 and V43: a counter that does not repeat runs to the limit", () => {
  const e = run("  lda #0\n  sta $02\n  sta $03\n  sta $04\n  rts", "  inc $02\n  bne done\n  inc $03\n  bne done\n  inc $04\ndone:\n  rts", {}, { maxCalls: 700 });
  assert.equal(e.loop, undefined);
  assert.equal(e.calls, 700);
});

test("section 6: a read of an unmodelled source is unsupported-runtime", () => {
  for (const address of ["$d012", "$d41b", "$d400", "$dc04", "$a000", "$e000"]) {
    const e = run("  rts", `  lda ${address}\n  rts`);
    assert.equal(e.failure?.reason, "unsupported-runtime", address);
    assert.equal(e.failure.call, 1);
    assert.equal(e.calls, 0);
  }
});

test("section 6: interrupts that are not modelled are unsupported-runtime", () => {
  assert.equal(run("  lda #$81\n  sta $dd0d\n  rts", "  rts").failure?.reason, "unsupported-runtime");
  assert.equal(run("  rts", "  brk\n  rts").failure?.reason, "unsupported-runtime");
  assert.equal(run("  rts", "  rts", { playAddress: 0 }).failure?.reason, "unsupported-runtime");
});

test("section 6: a jam and a call over its cycle budget are player-failed, complete calls are kept", () => {
  const jam = run("  rts", "  inc $02\n  lda $02\n  sta $d400\n  cmp #3\n  bne ok\n  .byte $02\nok:\n  rts");
  assert.equal(jam.failure?.reason, "player-failed");
  assert.equal(jam.failure.call, 3);
  assert.equal(jam.calls, 2);
  assert.equal(jam.value.length, 2);
  assert.equal(run("  rts", "loop:\n  jmp loop").failure?.reason, "player-failed");
  assert.equal(run("loop:\n  jmp loop", "  rts").failure?.call, 0);
});

test("section 6: the time limit gives timeout", () => {
  assert.equal(run("  rts", "  inc $02\n  rts", {}, { deadline: 0 }).failure?.reason, "timeout");
});

test("V75: two captures of one image are equal", () => {
  const once = () => run("  rts", "  lda $4000\n  adc $02\n  sta $02\n  sta $d400\n  rts", {}, { maxCalls: 50 });
  assert.deepEqual(once(), once());
});
