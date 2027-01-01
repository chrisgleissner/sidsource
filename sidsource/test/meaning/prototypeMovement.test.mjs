// PROTOTYPE (audit/lang): the scenarios of doc/specs/0001-tables-until-the-next-attack.md and 0002-pitch-rests-on-the-row.md.
// Neither field is accepted. The expected registers follow from the specs, by hand and not from a run.
import test from "#test/runner";
import assert from "#test/assert";
import { compileSidSourceBytes } from "../../src/sidSourceOps.ts";
import { parseSidSource } from "../../src/sidsource.ts";
import { play, ramp, score, times } from "./kit.mjs";

const SOUND = "waveform: pulse, adsr: [1, 2, 10, 4]";
const SWEEP = `${SOUND}, pulsetable: [{ set: 512 }, { add: 16, frames: 200 }]`;
const between = (text) => text.replace("frames: [8]", "frames: [8], pitch_moves: between_rows");
const bytes = (text) => Buffer.from(compileSidSourceBytes(parseSidSource(text), { format: "sid" }).bytes);

test("tables_end: next_attack keeps the pulse table moving through a hard restart, with the gate closed", () => {
  const r = play(score({ instruments: { a: `${SWEEP}, tables_end: next_attack` }, voices: ['"C3", "E3", "~"'] }), 24);
  assert.deepEqual(r.control.slice(5, 9), [0x41, 0x40, 0x40, 0x41]);
  assert.deepEqual(r.pulse.slice(0, 16), [...ramp(8, 512, 16), ...ramp(8, 512, 16)]);
});

test("tables_end: next_attack keeps both tables moving after a rest, until the next attack", () => {
  const wave = "wavetable: [{ wave: pulse, frames: 4 }, { wave: saw, frames: 4 }], loop: 0";
  const r = play(score({ instruments: { a: `${SWEEP}, ${wave}, tables_end: next_attack` }, voices: ['"C3", "-", "E3"'] }), 20);
  assert.deepEqual(r.pulse.slice(0, 16), ramp(16, 512, 16));
  assert.deepEqual(r.control.slice(0, 17), [...times(4, 0x41), ...times(4, 0x21), ...times(4, 0x40), ...times(4, 0x20), 0x41]);
});

test("without tables_end, and with tables_end: release, a score keeps its bytes and its tables stand in the restart", () => {
  const text = (more) => score({ instruments: { a: `${SWEEP}${more}` }, voices: ['"C3", "E3", "~"'] });
  assert.deepEqual(bytes(text(", tables_end: release")), bytes(text("")));
  assert.deepEqual(play(text(""), 24).pulse.slice(0, 8), [...ramp(6, 512, 16), 592, 592]);
});

test("pitch_moves: between_rows leaves a slide and a table step of the pulse apart: only the pitch rests in the first call of a row", () => {
  const r = play(between(score({ instruments: { a: `${SWEEP}, slide: { add: 10 }` }, voices: ['"C3", "~", "~"'] })), 20);
  const start = r.frequency[0];
  // Seven moves in the first row, a rest in call 8, seven moves more, a rest in call 16.
  assert.deepEqual(r.frequency.slice(0, 18).map((f) => f - start), [0, 10, 20, 30, 40, 50, 60, 70, 70, 80, 90, 100, 110, 120, 130, 140, 140, 150]);
  assert.deepEqual(r.pulse.slice(0, 18), ramp(18, 512, 16));
});

test("without pitch_moves, and with every_call, a score keeps its bytes", () => {
  const text = score({ instruments: { a: `${SWEEP}, slide: { add: 10 }` }, voices: ['"C3", "~", "~"'] });
  assert.deepEqual(bytes(text.replace("frames: [8]", "frames: [8], pitch_moves: every_call")), bytes(text));
});

test("wrong values are refused with their place", () => {
  const text = score({ instruments: { a: SWEEP }, voices: ['"C3", "~", "~"'] });
  assert.throws(() => parseSidSource(text.replace(SWEEP, `${SWEEP}, tables_end: never`)), /instruments\.a\.tables_end: expected release or next_attack/);
  assert.throws(() => parseSidSource(text.replace("frames: [8]", "frames: [8], pitch_moves: sometimes")), /tempo\.pitch_moves: expected every_call or between_rows/);
  assert.throws(() => parseSidSource(text.replace("frames: [8]", "frames: [1], pitch_moves: between_rows")), /tempo\.pitch_moves: between_rows needs rows of at least 2 frames/);
});
