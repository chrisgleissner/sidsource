// A note sounds with its own instrument, also when instruments that differ only in `hard_restart` are one for the player
// and a glide or vibrato changes how the wavetable of one of them is laid out. The envelopes and waveforms expected are
// those that the score states.
import assert from "node:assert/strict";
import test from "node:test";
import { play, score } from "./kit.mjs";

const table = 'waveform: saw, adsr: [0, 6, 4, 0], wavetable: [{ wave: saw, note: "+12" }, { wave: saw }]';
const others = { low: "waveform: tri, adsr: [0, 13, 2, 0]", high: "waveform: pulse, adsr: [0, 3, 2, 0]" };
// Rows of 8 calls: the two table instruments on calls 0 and 8, a legato note on call 16, `low` on 24 and `high` on 32.
const check = (instruments, legato) => {
  const out = play(score({ instruments: { ...instruments, ...others }, voices: [`C4@a, C4@b, ${legato}, C4@low, C4@high`] }), 40);
  assert.deepEqual([24, 32].map((call) => [out.envelope[call], out.control[call]]), [[0x0d20, 0x11], [0x0320, 0x41]]);
};

for (const restart of ["{ frames: 1 }", "{ frames: 0 }", "{ frames: 2, adsr: [0, 0, 0, 0] }", "{ frames: 2, test: true }"]) {
  test(`hard_restart ${restart}: a glide on one of two otherwise equal instruments leaves the other instruments alone`, () => {
    check({ a: table, b: `${table}, hard_restart: ${restart}` }, "{ note: G4, legato: true, portamento: 2 }");
  });
}

test("a slur on a wavetable with cents on one of two otherwise equal instruments leaves the other instruments alone", () => {
  const cents = 'waveform: saw, adsr: [0, 6, 4, 0], wavetable: [{ wave: saw, note: "+12", cents: 20 }, { wave: saw }]';
  check({ a: cents, b: `${cents}, hard_restart: { frames: 1 }` }, "{ note: G4, legato: true }");
});
