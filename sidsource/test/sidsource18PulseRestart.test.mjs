// A pulse table with `reset: false` does not stop at a hard restart that the instrument writes.
import test from "#test/runner";
import assert from "#test/assert";
import { playDoc, voice } from "./helpers/sidSourceEmulator.mjs";

// A row lasts 8 calls, and the restart takes calls 6 and 7.
const score = (restart) => `sidsource: "1.8"
title: Pulse table through a restart
tempo: { frames: [8], row: 0.25 }
instruments: { l: { waveform: pulse, adsr: [0, 6, 10, 2], hard_restart: ${restart}, pulsetable: { reset: false, steps: [{ set: 512 }, { add: 16, frames: 100 }] } } }
voices: [{ id: 1, instrument: l, patterns: { p: { length: 0.25, groove: "C3 E3" } } }]
tracks: { v1: { play: p } }
`;

for (const restart of ["{ frames: 2 }", "{ frames: 2, test: true }", "{ frames: 2, adsr: [0, 0, 0, 0] }"]) {
  test(`a pulse table with reset: false goes on through hard_restart ${restart}`, () => {
    const { pw } = voice(playDoc(score(restart), 12).calls.map(({ regs }) => regs), 0);
    assert.deepEqual(pw.slice(0, 8), [512, 528, 544, 560, 576, 592, 608, 624]);
    // The attack sets pulse_width, 2048, and the table goes on with its `add` step.
    assert.deepEqual(pw.slice(8), [2064, 2080, 2096, 2112]);
  });
}
