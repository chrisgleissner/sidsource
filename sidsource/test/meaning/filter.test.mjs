// The paragraph "Filter" in the section "When things happen" of data/sound/sidsource.md: the filter belongs to the SID and
// goes on until a note changes it. The expected registers follow from that sentence, by hand and not from a run.
import test from "#test/runner";
import assert from "#test/assert";
import { play, ramp, score, times } from "./kit.mjs";

const PLAIN = "waveform: pulse, pulse_width: 1000, adsr: [1, 2, 10, 4]";
const SWEEP = `${PLAIN}, filtertable: [{ cutoff: 400, type: lowpass, resonance: 9 }, { add: 8, frames: 200 }]`;

/** Cutoff, resonance, route and mode of each call as lists. */
function expectFilter(r, cutoff, { resonance, route, mode }) {
  assert.deepEqual(r.cutoff, cutoff);
  assert.deepEqual(r.resonance, times(cutoff.length, resonance), "resonance");
  assert.deepEqual(r.route, times(cutoff.length, route), "route");
  assert.deepEqual(r.mode, times(cutoff.length, mode), "mode");
}

test("a filter table goes on through the hard restart of its voice and starts again with the attack", () => {
  const r = play(score({ instruments: { a: SWEEP }, voices: ['"C3", "E3", "~"'] }), 24);
  assert.deepEqual(r.control.slice(5, 9), [0x41, 0x40, 0x40, 0x41]);
  expectFilter(r, [...ramp(8, 400, 8), ...ramp(16, 400, 8)], { resonance: 9, route: 1, mode: 1 });
});

test("the same with a hard restart that sets its own ADSR and the TEST bit", () => {
  const r = play(score({ instruments: { a: `${SWEEP}, hard_restart: { frames: 3, adsr: [0, 15, 0, 0], test: true }` }, voices: ['"C3", "E3", "~"'] }), 24);
  assert.deepEqual(r.control.slice(4, 9), [0x41, 0x48, 0x48, 0x48, 0x41]);
  expectFilter(r, [...ramp(8, 400, 8), ...ramp(16, 400, 8)], { resonance: 9, route: 1, mode: 1 });
});

test("a filter table goes on after gate_off and through a rest", () => {
  const r = play(score({ instruments: { a: SWEEP }, voices: ['{ note: C3, gate_off: 3 }, "-", "-"'] }), 22);
  assert.deepEqual(r.control.slice(4, 6), [0x41, 0x40]);
  expectFilter(r, ramp(22, 400, 8), { resonance: 9, route: 1, mode: 1 });
});

test("a held voice stays filtered during the hard restart and the rest of another voice", () => {
  // Voice 1 plays notes with the filter table and routes voice 2; voice 2 holds one note.
  const sweep = SWEEP.replace("resonance: 9", "resonance: 9, route: [1, 2]");
  const r = play(score({ instruments: { a: sweep, pad: PLAIN }, voices: ['"C3", "E3", "-", "-"', '"C3@pad", "~", "~", "~"'] }), 30, 2);
  assert.deepEqual(r.control, times(30, 0x41));
  expectFilter(r, [...ramp(8, 400, 8), ...ramp(22, 400, 8)], { resonance: 9, route: 3, mode: 1 });
});

test("a voice without a filter table does not touch the filter, neither with its notes nor with its restarts", () => {
  const r = play(score({ instruments: { a: SWEEP, dry: PLAIN }, voices: ['"C3", "~", "~", "~"', '"C3@dry", "E3@dry", "-", "C3@dry"'] }), 30);
  expectFilter(r, ramp(30, 400, 8), { resonance: 9, route: 1, mode: 1 });
});

const SECOND = `${PLAIN}, filtertable: [{ cutoff: 1000, type: bandpass, resonance: 4 }, { add: 2, frames: 200 }]`;

test("the filter table that started last drives the filter; a held note takes the filter back when that note is released", () => {
  // Voice 1 holds its note, so its table moves on unheard: in call 24 it is at 400 + 24 x 8 = 592. The restart of voice 2 in
  // calls 14 and 15 is no release, so voice 1 does not get the filter there.
  const r = play(score({ instruments: { a: SWEEP, b: SECOND }, voices: ['"C3", "~", "~", "~", "~", "E3"', '"-", "C3@b", "E3@b", "-", "-", "-"'] }), 46);
  assert.deepEqual(r.cutoff, [...ramp(8, 400, 8), ...ramp(8, 1000, 2), ...ramp(8, 1000, 2), ...ramp(16, 592, 8), ...ramp(6, 400, 8)]);
  assert.deepEqual(r.mode, [...times(8, 1), ...times(16, 2), ...times(22, 1)]);
  assert.deepEqual(r.resonance, [...times(8, 9), ...times(16, 4), ...times(22, 9)]);
  assert.deepEqual(r.route, [...times(8, 1), ...times(16, 3), ...times(22, 1)]);
});

test("a released note does not take the filter back: the table that started last goes on", () => {
  const r = play(score({ instruments: { a: SWEEP, b: SECOND }, voices: ['"C3", "-", "-", "-", "-"', '"-", "-", "C3@b", "-", "-"'] }), 38);
  assert.deepEqual(r.cutoff, [...ramp(16, 400, 8), ...ramp(22, 1000, 2)]);
  assert.deepEqual(r.route, [...times(16, 1), ...times(22, 2)]);
});

test("filter_env goes on when the note with the filter table is released, and not in its hard restart", () => {
  const head = "global_fx: { filter_env: { cutoff_base: 1200, sweep: 0, speed: 4, resonance: 5, type: highpass, voices: [2] } }";
  const r = play(score({ head, instruments: { a: SWEEP, dry: PLAIN }, voices: ['"C3", "E3", "-", "-"', '"C4@dry", "~", "~", "~"'] }), 24);
  assert.deepEqual(r.cutoff, [...ramp(8, 400, 8), ...ramp(8, 400, 8), ...times(8, 1200)]);
  assert.deepEqual(r.mode, [...times(16, 1), ...times(8, 4)]);
  assert.deepEqual(r.route, [...times(16, 1), ...times(8, 2)]);
});

test("filter fields of a set count as a table that holds: they stay through the restart and end with the next note without a table", () => {
  const set = '"C3", { note: "~", set: { cutoff: 900, resonance: 5, type: lowpass, route: [1] } }';
  const song = "timeline: [{ section: s, bars: 1, layers: { v1: p } }]";
  const next = play(score({ instruments: { a: PLAIN }, voices: [`${set}, "E3", "~"`], song }), 20);
  assert.deepEqual(next.control.slice(13, 17), [0x41, 0x40, 0x40, 0x41]);
  assert.deepEqual(next.cutoff.slice(8, 16), times(8, 900));
  assert.deepEqual(next.route, [...times(8, 0), ...times(8, 1), ...times(4, 0)]);
  const rest = play(score({ instruments: { a: PLAIN }, voices: [`${set}, "-", "-"`], song }), 30);
  assert.deepEqual(rest.cutoff.slice(8), times(22, 900));
  assert.deepEqual(rest.route, [...times(8, 0), ...times(22, 1)]);
});

test("a note without a filter table ends the table of its own voice", () => {
  const r = play(score({ instruments: { a: SWEEP, dry: PLAIN }, voices: ['"C3", "E3@dry", "~"'] }), 16);
  assert.deepEqual(r.cutoff.slice(0, 8), ramp(8, 400, 8));
  assert.deepEqual(r.route, [...times(8, 1), ...times(8, 0)]);
  assert.deepEqual(r.mode, [...times(8, 1), ...times(8, 0)]);
});

test("the filter goes on at the loop of the song", () => {
  // The pattern has 3 rows of 8 calls and starts with a rest: the second pass begins in call 24, its note in call 32.
  const r = play(score({ instruments: { a: SWEEP }, voices: ['"-", "C3", "~"'] }).replace('"p*4"', '"p"'), 36);
  assert.deepEqual(r.cutoff.slice(8), [...ramp(24, 400, 8), ...ramp(4, 400, 8)]);
  assert.deepEqual(r.route, [...times(8, 0), ...times(28, 1)]);
});

test("with filter.owner the filter holds its value from the release or the hard restart to the next attack", () => {
  const head = 'sids: [{ id: s, address: "$D400", filter: { owner: v1, route: [1, 2] } }]';
  const r = play(score({ head, instruments: { a: SWEEP }, voices: ['"C3", "E3", "-", "C3"', '"-"'] }), 28);
  expectFilter(r, [...ramp(6, 400, 8), 440, 440, ...ramp(8, 400, 8), ...times(8, 456), ...ramp(4, 400, 8)], { resonance: 9, route: 3, mode: 1 });
});

test("two SIDs: the filter without an owner goes on, the filter with one holds", () => {
  const text = score({
    head: 'sids: [{ id: s, address: "$D400" }, { id: t, address: "$D420", filter: { owner: v4, route: [1] } }]', instruments: { a: SWEEP }, voices: ['"C3", "-", "-"'],
    song: 'tracks: { v1: { play: "p*4" }, v4: { play: "q*4" } }',
  }).replace("\ntracks:", '\n  - { id: 4, instrument: a, patterns: { q: { length: 0.25, groove: ["C3", "-", "-"] } } }\ntracks:');
  assert.deepEqual(play(text, 20).cutoff, ramp(20, 400, 8));
  assert.deepEqual(play(text, 20, 1, 0xd420).cutoff, [...ramp(8, 400, 8), ...times(12, 456)]);
});
