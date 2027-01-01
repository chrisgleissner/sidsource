// The section "When things happen" of data/sound/sidsource.md: start of a note, tables, release, hard restart, tempo and
// the order within a call. The expected registers follow from the sentence above each test, by hand and not from a run.
//
// Frequency registers on PAL are round(Hz x 16777216 / 985248): C3 130.81 Hz = 2228, E3 164.81 Hz = 2807, C4 261.63 Hz = 4455,
// C5 523.25 Hz = 8910. ADSR [1, 2, 10, 4] is $12A4. Control: pulse $40, saw $20, noise $80, plus 1 with the gate on.
import test from "#test/runner";
import assert from "#test/assert";
import { play, ramp, score, times, writeOrder } from "./kit.mjs";

const PLAIN = "waveform: pulse, pulse_width: 1000, adsr: [1, 2, 10, 4]";
const RESTART = "hard_restart: { frames: 2, adsr: [0, 15, 0, 1] }";

test("call 0 opens the gate and writes the envelope, the pitch and the first step of each table", () => {
  const r = play(score({
    instruments: { a: `${PLAIN}, wavetable: [{ wave: noise, note: C5 }, { wave: saw, note: "+0", frames: 2 }, { wave: pulse, note: "+0" }], pulsetable: [{ set: 512 }], filtertable: [{ cutoff: 400, resonance: 9 }]` },
    voices: ['"C3", "~"'],
  }), 6);
  assert.deepEqual(r.control, [0x81, 0x21, 0x21, 0x41, 0x41, 0x41]);
  assert.deepEqual(r.frequency, [8910, 2228, 2228, 2228, 2228, 2228]);
  assert.deepEqual(r.envelope, times(6, 0x12a4));
  assert.deepEqual(r.pulse, times(6, 512));
  assert.deepEqual([r.cutoff[0], r.resonance[0], r.route[0], r.mode[0]], [400, 9, 1, 1]);
});

test("a step of n frames holds for n calls, and an add step adds in its first call already", () => {
  const r = play(score({
    instruments: { a: `${PLAIN}, pulsetable: [{ set: 512, frames: 2 }, { add: 16, frames: 3 }, { set: 900 }], filtertable: [{ cutoff: 400, frames: 3 }, { add: 8, frames: 2 }]` },
    voices: ['"C3", "~"'],
  }), 8);
  assert.deepEqual(r.pulse, [512, 512, 528, 544, 560, 900, 900, 900]);
  assert.deepEqual(r.cutoff, [400, 400, 400, 408, 416, 416, 416, 416]);
});

test("a first add step starts from the pulse width of the note, already in call 0", () => {
  const r = play(score({ instruments: { a: `${PLAIN}, pulsetable: [{ add: 16, frames: 3 }]` }, voices: ['"C3", "~"'] }), 5);
  assert.deepEqual(r.pulse, [1016, 1032, 1048, 1048, 1048]);
});

test("a legato note changes the pitch in call 0, and its tables go on", () => {
  const r = play(score({
    instruments: { a: `${PLAIN}, wavetable: [{ wave: pulse, frames: 10 }, { wave: saw }], pulsetable: [{ set: 512 }, { add: 16, frames: 60 }]` },
    voices: ['"C3", { note: C4, legato: true }'],
  }), 14);
  assert.deepEqual(r.frequency, [...times(8, 2228), ...times(6, 4455)]);
  assert.deepEqual(r.control, [...times(10, 0x41), ...times(4, 0x21)]);
  assert.deepEqual(r.pulse, ramp(14, 512, 16));
});

test("at speed 2 a frame is two calls, and the first call stays the same", () => {
  const r = play(score({
    head: "speed: 2", instruments: { a: `${PLAIN}, wavetable: [{ wave: noise }, { wave: pulse }], pulsetable: [{ set: 512 }, { add: 16, frames: 2 }]` },
    voices: ['"C3", "~"'],
  }), 8);
  assert.deepEqual(r.control, [0x81, 0x81, ...times(6, 0x41)]);
  assert.deepEqual(r.pulse, [512, 512, 520, 528, 536, 544, 544, 544]);
});

test("a rest closes the gate in call 0; the wavetable holds the step that is due, the pulse table the last width", () => {
  const r = play(score({
    instruments: { a: `${PLAIN}, wavetable: [{ wave: pulse, note: "+0", frames: 7 }, { wave: pulse, note: "+0" }, { wave: saw, note: "+12", frames: 3 }, { wave: noise, note: C5 }], pulsetable: [{ set: 512 }, { add: 16, frames: 60 }]` },
    voices: ['"C3", "-", "-", "-"'],
  }), 16);
  assert.deepEqual(r.control, [...times(8, 0x41), ...times(8, 0x20)]);
  assert.deepEqual(r.frequency, [...times(8, 2228), ...times(8, 4455)]);
  assert.deepEqual(r.pulse, [...ramp(8, 512, 16), ...times(8, 624)]);
  assert.deepEqual(r.envelope, times(16, 0x12a4));
});

test("gate_off: 3 closes the gate three calls before the note ends", () => {
  const r = play(score({
    instruments: { a: `${PLAIN}, pulsetable: [{ set: 512 }, { add: 16, frames: 60 }]` }, voices: ['{ note: C3, gate_off: 3 }, "-"'],
  }), 10);
  assert.deepEqual(r.control, [...times(5, 0x41), ...times(5, 0x40)]);
  assert.deepEqual(r.pulse, [512, 528, 544, 560, ...times(6, 576)]);
});

test("a pulse table with reset: false or alternate goes on through a rest and a hard restart", () => {
  const instruments = { a: `${PLAIN}, pulsetable: { reset: false, steps: [{ set: 512 }, { add: 16, frames: 200 }] }` };
  assert.deepEqual(play(score({ instruments, voices: ['"C3", "-", "C3"'] }), 16).pulse, ramp(16, 512, 16));
  const restart = play(score({ instruments, voices: ['"C3", "E3"'] }), 8);
  assert.deepEqual([restart.control.slice(5), restart.pulse], [[0x41, 0x40, 0x40], ramp(8, 512, 16)]);
  // Entries of 5 calls: the first width in call 0, 2 and 4 of the C3, the rest goes on with the second, the next note starts again.
  const alternate = play(score({ tempo: "{ frames: [5], row: 0.25 }", instruments: { a: `${PLAIN}, pulsetable: { alternate: [820, 2137] }` }, voices: ['"C3", "-", "C3", "~"'] }), 18);
  assert.deepEqual(alternate.control.slice(4, 11), [0x41, 0x40, 0x40, 0x40, 0x40, 0x40, 0x41]);
  assert.deepEqual(alternate.pulse, [...Array.from({ length: 10 }, (_, i) => i % 2 ? 2137 : 820), ...Array.from({ length: 8 }, (_, i) => i % 2 ? 2137 : 820)]);
});

test("reset: false keeps the position in the pulse table, and only continue: true keeps the width as well", () => {
  const width = (fields) => play(score({
    instruments: { a: `waveform: pulse, pulse_width: 1000, adsr: [1, 2, 10, 4], pulsetable: { ${fields}, steps: [{ set: 512 }, { add: 16, frames: 200 }] }` },
    voices: ['"C3", "E3"'],
  }), 16).pulse;
  // The attack in call 8 sets 1000; then the step that is due, the add of 16, is taken in the same call.
  assert.deepEqual(width("reset: false"), [...ramp(8, 512, 16), ...ramp(8, 1016, 16)]);
  assert.deepEqual(width("reset: false, continue: true"), ramp(16, 512, 16));
});

test("set: { gate: false } closes the gate in call 0 and the tables go on", () => {
  // Square wave for 10 calls, then sawtooth; the gate is closed from call 8.
  const r = play(score({ instruments: { a: "adsr: [1, 2, 10, 4], waveform: pulse, wavetable: [{ wave: pulse, frames: 10 }, { wave: saw, frames: 50 }], pulsetable: [{ set: 512 }, { add: 16, frames: 200 }]" }, voices: ['"C3", { note: "~", set: { gate: false } }, "~"'] }), 20);
  assert.deepEqual(r.control, [...times(8, 0x41), ...times(2, 0x40), ...times(10, 0x20)]);
  assert.deepEqual(r.pulse, ramp(20, 512, 16));
});

test("a hard restart takes the last calls before the attack: gate off, restart ADSR; the tables stop", () => {
  const r = play(score({
    instruments: { a: `${PLAIN}, ${RESTART}, wavetable: [{ wave: pulse, note: "+0", frames: 5 }, { wave: saw, note: "+12" }, { wave: noise, note: C5 }], pulsetable: [{ set: 512 }, { add: 16, frames: 60 }]` },
    voices: ['"C3", "E3", "-", "-"'],
  }), 9);
  // The noise step is due in call 6, the first call of the restart, and holds. The pulse table stops on the width of call 5.
  assert.deepEqual(r.control, [...times(5, 0x41), 0x21, 0x80, 0x80, 0x41]);
  assert.deepEqual(r.frequency, [...times(5, 2228), 4455, 8910, 8910, 2807]);
  assert.deepEqual(r.envelope, [...times(6, 0x12a4), 0x0f01, 0x0f01, 0x12a4]);
  assert.deepEqual(r.pulse, [512, 528, 544, 560, 576, 592, 592, 592, 512]);
});

test("a hard restart of 0 frames is a release in the last call before the attack", () => {
  const r = play(score({ instruments: { a: `${PLAIN}, hard_restart: { frames: 0 }` }, voices: ['"C3", "E3", "~"'] }), 12);
  assert.deepEqual(r.control, [...times(7, 0x41), 0x40, ...times(4, 0x41)]);
  assert.deepEqual(r.envelope, times(12, 0x12a4));
});

test("after a rest the hard restart takes the last calls of the rest; the first note of a voice has none", () => {
  const r = play(score({ instruments: { a: `${PLAIN}, ${RESTART}` }, voices: ['"C3", "-", "E3", "~"'] }), 17);
  assert.deepEqual(r.envelope, [...times(14, 0x12a4), 0x0f01, 0x0f01, 0x12a4]);
  assert.deepEqual(r.control, [...times(8, 0x41), ...times(8, 0x40), 0x41]);
});

test("a new tempo moves the notes and their restarts, and not the speed of a table", () => {
  // One bar of 16 rows of 6 and 5 calls is 88 calls; then a row has 4 calls. Each note has its restart in the last 2 calls before the next.
  const r = play(score({
    tempo: "{ frames: [6, 5], row: 0.25 }", instruments: { a: `${PLAIN}, ${RESTART}, pulsetable: [{ set: 512 }, { add: 16, frames: 60 }]` }, voices: ['"C3"'],
    song: 'timeline: [{ bars: 1, layers: { v1: p } }, { bars: 1, tempo: { frames: [4], row: 0.25 }, layers: { v1: p } }]',
  }), 98);
  const note = (calls) => [...times(calls - 2, 0x41), 0x40, 0x40];
  assert.deepEqual(r.control.slice(0, 17), [...note(6), ...note(5), ...note(6)]);
  assert.deepEqual(r.control.slice(77, 96), [...note(6), ...note(5), ...note(4), ...note(4)]);
  assert.deepEqual(r.pulse.slice(77, 92), [512, 528, 544, 560, 560, 560, 512, 528, 544, 544, 544, 512, 528, 528, 528]);
});

test("a call writes voice 1, 2 and 3 and then the filter; a voice writes frequency, pulse width, envelope and control", () => {
  const calls = writeOrder(score({ instruments: { a: `${PLAIN}, filtertable: [{ cutoff: 400 }]` }, voices: ['"C3", "~"', '"E3", "~"', '"C4", "~"'] }), 3);
  const voice = (at) => [0, 1, 2, 3, 5, 6, 4].map((reg) => at + reg);
  for (const order of calls) assert.deepEqual(order, [...voice(0), ...voice(7), ...voice(14), 21, 22, 23, 24]);
});

test("a legato note behind a tie at the loop target keeps the gate open in every round", () => {
  // Three entries of 8 calls: C3, a tie at the loop target (call 8), E3. The round is 16 calls long and never attacks again.
  const text = `sidsource: 1.8
title: Tie
tempo: { frames: [8], row: 0.25 }
player: { soft_start: false }
instruments: { a: { ${PLAIN}, gate_off: 2, ${RESTART} } }
voices: [{ id: 1, instrument: a, patterns: { p: { length: 0.25, groove: [C3] }, q: { length: 0.25, groove: ["~", { note: E3, legato: true }] } } }]
tracks: { v1: { play: p q, loop_to: 2 } }
`;
  const r = play(text, 48);
  assert.deepEqual(r.control, times(48, 0x41));
  assert.deepEqual(r.frequency, [...times(16, 2228), ...times(32, 2807)]);
  assert.deepEqual(r.envelope, times(48, 0x12a4));
});

test("a tie at the loop target holds the last note of the round until the next note attacks", () => {
  // Four entries of 8 calls: C3, a tie at the loop target (call 8), E3, C3. The round is 24 calls long.
  // The gate closes two calls before each attack (calls 14, 22, 38, 46), and not at the end of the round (call 30).
  const text = `sidsource: 1.8
title: Tie
tempo: { frames: [8], row: 0.25 }
player: { soft_start: false }
instruments: { a: { ${PLAIN}, gate_off: 2, ${RESTART} } }
voices: [{ id: 1, instrument: a, patterns: { p: { length: 0.25, groove: [C3] }, q: { length: 0.25, groove: ["~", E3, C3] } } }]
tracks: { v1: { play: p q, loop_to: 2 } }
`;
  const r = play(text, 54);
  assert.deepEqual(r.control.flatMap((x, n) => (x & 1 ? [] : [n])), [14, 15, 22, 23, 38, 39, 46, 47]);
});
