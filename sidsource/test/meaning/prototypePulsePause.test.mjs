// PROTOTYPE (audit/pulse-pause): the scenarios of doc/specs/0011-pause-of-a-pulse-table.md. Neither field is accepted.
// The expected registers follow from the spec, by hand and not from a run.
import test from "#test/runner";
import assert from "#test/assert";
import { compileSidSourceBytes } from "../../src/sidSourceOps.ts";
import { parseSidSource } from "../../src/sidsource.ts";
import { play, ramp, score, times } from "./kit.mjs";

const SOUND = "waveform: pulse, adsr: [1, 2, 10, 4]";
const table = (more) => `${SOUND}, pulsetable: { ${more}steps: [{ set: 512 }, { add: 16, frames: 200 }] }`;
const PAUSE = '{ note: "~", set: { pulsetable: pause } }';
const bytes = (text) => Buffer.from(compileSidSourceBytes(parseSidSource(text), { format: "sid" }).bytes);

test("set: { pulsetable: pause } holds the width for one call, and the table goes on where it stood", () => {
  const r = play(score({ instruments: { a: table("") }, voices: [`"C3", "~", ${PAUSE}, "~"`] }), 26);
  // Calls 0 to 15 move. Call 16 repeats the width of call 15, 512 + 15 * 16 = 752.
  assert.deepEqual(r.pulse.slice(0, 26), [...ramp(16, 512, 16), ...ramp(10, 752, 16)]);
  assert.deepEqual(r.control.slice(0, 24), times(24, 0x41));
});

test("a pause does not use up a call of the step: a turn comes one call later", () => {
  const r = play(score({ instruments: { a: `${SOUND}, pulsetable: [{ set: 512 }, { add: 16, frames: 9 }, { add: -16, frames: 20 }]` }, voices: [`"C3", ${PAUSE}, "~"`] }), 14);
  // Seven steps up, the pause in call 8, two steps up to 656, then down.
  assert.deepEqual(r.pulse.slice(0, 14), [...ramp(8, 512, 16), 624, 640, 656, 640, 624, 608]);
});

test("a pause without a running table changes nothing, now and for the next note", () => {
  const voices = (entry) => [`"C3", "-", "C3@b", ${entry}, "C3", "~"`];
  const text = (entry) => score({ instruments: { a: table(""), b: SOUND }, voices: voices(entry) });
  assert.deepEqual(play(text(PAUSE), 48).pulse, play(text('"~"'), 48).pulse);
});

test("row_pause: 2 holds the width two calls before each row, and call 0 of a note still starts the table", () => {
  const r = play(score({ instruments: { a: table("row_pause: 2, ") }, voices: ['"C3", "~", "E3"'] }), 20);
  // The rows begin in calls 0, 8 and 16. Calls 6 and 14 stand still.
  assert.deepEqual(r.pulse.slice(0, 14), [512, 528, 544, 560, 576, 592, 592, 608, 624, 640, 656, 672, 688, 704]);
  assert.deepEqual(r.pulse.slice(16, 20), [512, 528, 544, 560]);
});

test("row_pause: 0 holds the width in the first call of each row, but not in the call of an attack", () => {
  const r = play(score({ instruments: { a: table("row_pause: 0, ") }, voices: ['"C3", "~", "~"'] }), 18);
  assert.deepEqual(r.pulse, [...ramp(8, 512, 16), 624, ...ramp(7, 640, 16), 736, 752]);
});

test("a row that is too short for the pause has none", () => {
  const r = play(score({ tempo: "{ frames: [6, 2], row: 0.25 }", instruments: { a: table("row_pause: 2, ") }, voices: ['"C3", "~", "~", "~", "~"'] }), 16);
  // The rows begin in calls 0, 6, 8, 14 and 16. Calls 4 and 12 stand still. The rows of two calls have no call between their first and the two before the next row.
  assert.deepEqual(r.pulse, [512, 528, 544, 560, 560, 576, 592, 608, 624, 640, 656, 672, 672, 688, 704, 720]);
});

test("the table goes on across an attack when the next instrument starts in the rest of it with continue", () => {
  const rest = `${SOUND}, pulsetable: { continue: true, row_pause: 2, steps: [{ add: 16, frames: 190 }] }`;
  const r = play(score({ instruments: { a: `${table("row_pause: 2, ")}, tables_end: next_attack`, b: rest }, voices: ['"C3", "C3@b", "~"'] }), 16);
  // The second note begins in call 8. Calls 6 and 14 stand still, the call of the attack moves.
  assert.deepEqual(r.pulse, [512, 528, 544, 560, 576, 592, 592, 608, 624, 640, 656, 672, 688, 704, 704, 720]);
});

test("row_pause follows rows of two lengths, and each table has its own", () => {
  const r = (voice) => play(score({ tempo: "{ frames: [4, 6], row: 0.25 }", instruments: { a: table("row_pause: 1, "), b: table("") }, voices: ['"C3", "~", "~", "~"', '"C3@b", "~", "~", "~"'] }), 14, voice).pulse;
  // The rows begin in calls 0, 4, 10 and 14: calls 3, 9 and 13 stand still.
  assert.deepEqual(r(1), [512, 528, 544, 544, 560, 576, 592, 608, 624, 624, 640, 656, 672, 672]);
  assert.deepEqual(r(2), ramp(14, 512, 16));
});

test("row_pause counts player calls at speed 2", () => {
  const r = play(score({ tempo: "{ frames: [4], row: 0.25 }", head: "speed: 2", instruments: { a: `${SOUND}, pulsetable: { row_pause: 2, steps: [{ set: 512, calls: 1 }, { add: 16, calls: 200 }] }` }, voices: ['"C3", "~", "~"'] }), 12);
  // A row of 4 frames has 8 calls; call 6 stands still.
  assert.deepEqual(r.pulse, [512, 528, 544, 560, 576, 592, 592, 608, 624, 640, 656, 672]);
});

test("a pause and row_pause together: the pauses in the rows keep their calls", () => {
  const r = play(score({ instruments: { a: table("row_pause: 2, ") }, voices: [`"C3", ${PAUSE}, "~", "~"`] }), 24);
  // Calls 6, 14 and 22 belong to the rows, call 8 to the pause.
  assert.deepEqual(r.pulse, [512, 528, 544, 560, 576, 592, 592, 608, 608, 624, 640, 656, 672, 688, 688, 704, 720, 736, 752, 768, 784, 800, 800, 816]);
});

test("both pauses act through a hard restart and a release with tables_end: next_attack", () => {
  const r = play(score({ instruments: { a: `${table("row_pause: 2, ")}, tables_end: next_attack` }, voices: [`"C3", { note: "~", set: { gate: false } }, ${PAUSE}, "E3"`] }), 26);
  assert.deepEqual(r.control.slice(7, 9), [0x41, 0x40]);
  // Calls 6, 14 and 22 stand in the rows, call 16 by the event; the restart of the E3 takes calls 22 and 23.
  assert.deepEqual(r.pulse.slice(8, 26), [624, 640, 656, 672, 688, 704, 704, 720, 720, 736, 752, 768, 784, 800, 800, 816, 512, 528]);
});

test("pitch_moves: between_rows and row_pause rest in their own calls", () => {
  const text = score({ instruments: { a: `${table("row_pause: 2, ")}, slide: { add: 10 }` }, voices: ['"C3", "~", "~"'] }).replace("frames: [8]", "frames: [8], pitch_moves: between_rows");
  const r = play(text, 10);
  assert.deepEqual(r.frequency.map((f) => f - r.frequency[0]), [0, 10, 20, 30, 40, 50, 60, 70, 70, 80]);
  assert.deepEqual(r.pulse, [512, 528, 544, 560, 576, 592, 592, 608, 624, 640]);
});

test("reset: false keeps the place of a table with pauses, and continue: true its width", () => {
  const steps = (more) => `${SOUND}, pulse_width: 512, hard_restart: { frames: 0 }, pulsetable: { ${more}, row_pause: 2, steps: [{ add: 16, frames: 200 }] }`;
  const kept = play(score({ instruments: { a: steps("continue: true") }, voices: ['"C3", "E3", "~"'] }), 12).pulse;
  const width = kept[7];
  // The attack in call 8 goes on from the width before it.
  assert.deepEqual(kept.slice(8, 12), ramp(4, width + 16, 16));
  const r = play(score({ instruments: { a: steps("reset: false") }, voices: ['"C3", "E3", "~"'] }), 16).pulse;
  assert.deepEqual(r.slice(8, 16), [528, 544, 560, 576, 592, 608, 608, 624]);
});

test("with steady_writes the pauses act as without", () => {
  const text = (player) => score({ player, instruments: { a: table("row_pause: 2, ") }, voices: [`"C3", ${PAUSE}, "~", "~"`] });
  // steady_writes sends the registers of a call at the start of the next one.
  assert.deepEqual(play(text("soft_start: false, steady_writes: true"), 24).pulse.slice(1), play(text("soft_start: false"), 23).pulse);
});

test("wrong values are refused with their place", () => {
  const text = (instrument, entry = '"~"', tempo) => score({ instruments: { a: instrument }, voices: [`"C3", ${entry}`], ...(tempo ? { tempo } : {}) });
  assert.throws(() => parseSidSource(text(table(""), '{ note: "~", set: { pulsetable: stop } }')), /set\.pulsetable: expected pause or \{ use, step \}/);
  assert.throws(() => parseSidSource(text(table("row_pause: first, "))), /instruments\.a\.pulsetable\.row_pause/);
  assert.throws(() => bytes(text(table("row_pause: 8, "))), /row_pause: 8 needs a row of at least 9 player calls; the longest has 8/);
  assert.throws(() => bytes(text(table("row_pause: 2, "), '"~"', "120")), /row_pause in a pulsetable needs a frame grid/);
  assert.throws(() => bytes(score({ instruments: { a: table("") }, voices: [`"C3", "-", ${PAUSE}`] })), /set on a tie after a rest/);
});
