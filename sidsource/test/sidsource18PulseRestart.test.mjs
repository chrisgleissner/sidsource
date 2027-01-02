// A pulse table with `reset: false` does not stop at a hard restart that the instrument writes.
import test from "#test/runner";
import assert from "#test/assert";
import { playDoc, voice } from "./helpers/sidSourceEmulator.mjs";

// A row lasts 8 calls, and the restart takes calls 6 and 7.
const score = (restart, groove = "C3 E3", extraInstrument = "") => `sidsource: "1.8"
title: Pulse table through a restart
tempo: { frames: [8], row: 0.25 }
instruments:
  l: { waveform: pulse, adsr: [0, 6, 10, 2], hard_restart: ${restart}, pulsetable: { reset: false, steps: [{ set: 512 }, { add: 16, frames: 100 }] } }
  ${extraInstrument}
voices: [{ id: 1, instrument: l, patterns: { p: { length: 0.25, groove: "${groove}" } } }]
tracks: { v1: { play: p } }
`;
const registers = (calls) => voice(calls.map(({ regs }) => regs), 0);

for (const restart of ["{ frames: 2 }", "{ frames: 2, test: true }", "{ frames: 2, adsr: [0, 0, 0, 0] }"]) {
  test(`a pulse table with reset: false goes on through hard_restart ${restart}`, () => {
    const { pw } = registers(playDoc(score(restart), 12).calls);
    assert.deepEqual(pw.slice(0, 8), [512, 528, 544, 560, 576, 592, 608, 624]);
    // The attack sets pulse_width, 2048, and the table goes on with its `add` step.
    assert.deepEqual(pw.slice(8), [2064, 2080, 2096, 2112]);
  });
}

test("a zero-frame hard restart releases in the last call without stopping the sweep", () => {
  const { ctrl, pw } = registers(playDoc(score("{ frames: 0 }"), 10).calls);
  assert.deepEqual(ctrl.slice(6, 9), [0x41, 0x40, 0x41]);
  assert.deepEqual(pw.slice(6), [608, 624, 2064, 2080]);
});

test("regate closes and opens the gate in the attack call while the sweep continues", () => {
  const { calls } = playDoc(score("{ frames: 0, regate: true }"), 10);
  const { ctrl, pw } = registers(calls);
  assert.deepEqual(ctrl.slice(6, 9), [0x41, 0x41, 0x41]);
  const writes = calls[8].writes.filter(({ addr }) => addr === 0xd404).map(({ value }) => value);
  assert.equal(writes[0], 0x40);
  assert.equal(writes.at(-1), 0x41);
  assert.deepEqual(pw.slice(6), [608, 624, 2064, 2080]);
});

test("a restart uses the pulse reset setting of the instrument that is playing", () => {
  const reset = "r: { waveform: pulse, adsr: [0, 6, 10, 2], hard_restart: { frames: 2 }, pulsetable: { reset: true, steps: [{ set: 1000 }, { add: 8, frames: 100 }] } }";
  const { pw } = registers(playDoc(score("{ frames: 2 }", "C3 E3@r G3@r A3", reset), 26).calls);
  // The first instrument adds 16 on calls 6 and 7. The second holds 1000 + 5 * 8
  // through calls 14 and 15, and starts at 1000 again at the next attack.
  assert.deepEqual(pw.slice(5, 10), [592, 608, 624, 1000, 1008]);
  assert.deepEqual(pw.slice(12, 18), [1032, 1040, 1040, 1040, 1000, 1008]);
  assert.deepEqual(pw.slice(21), [1040, 1040, 1040, 512, 528]);
});

test("the sweep keeps moving through a rest and the restart before the next attack", () => {
  const { ctrl, pw } = registers(playDoc(score("{ frames: 2, test: true }", "C3 - E3"), 18).calls);
  assert.deepEqual(ctrl.slice(7, 17), [0x41, ...Array(6).fill(0x40), 0x48, 0x48, 0x41]);
  // The rest starts at call 8, the restart at 14, and the attack at 16.
  assert.deepEqual(pw.slice(7, 16), [624, 640, 656, 672, 688, 704, 720, 736, 752]);
  assert.deepEqual(pw.slice(16), [2064, 2080]);
});

test("the sweep runs through a restart that a tie at the loop target carries from another instrument", () => {
  const { calls } = playDoc(`sidsource: "1.8"
title: Loop tie
tempo: { frames: [8], row: 0.25 }
instruments:
  b: { waveform: pulse, hard_restart: { frames: 0 } }
  a: { waveform: pulse, hard_restart: { frames: 2, test: true }, pulsetable: { reset: false, steps: [{ set: 512 }, { add: 16, frames: 100 }] } }
voices: [{ id: 1, instrument: b, patterns: { p: { length: 0.25, groove: [C3] }, q: { length: 0.25, groove: ["~", C3@a] } } }]
tracks: { v1: { play: p q, loop_to: 2 } }
`, 34);
  const { pw } = registers(calls);
  // The round of the tie ends with the restart in calls 30 and 31; the table adds 16 in each call since call 16.
  assert.deepEqual(pw.slice(28, 32).map((width, n) => width - pw[27 + n]), [16, 16, 16, 16]);
});

test("the sweep runs through the restart at the end of the track loop", () => {
  const { ctrl, pw } = registers(playDoc(score("{ frames: 2, test: true }"), 19).calls);
  assert.deepEqual(ctrl.slice(13, 17), [0x41, 0x48, 0x48, 0x41]);
  // The second attack set 2048 at call 8. Calls 14 and 15 add the seventh and eighth increments.
  assert.deepEqual(pw.slice(13), [2144, 2160, 2176, 2064, 2080, 2096]);
});
