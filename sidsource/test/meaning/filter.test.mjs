// The paragraph "Filter" in the section "When things happen" of data/sound/sidsource.md: the filter belongs to the SID and
// goes on until a note changes it. The expected registers follow from that sentence, by hand and not from a run.
import test from "#test/runner";
import assert from "#test/assert";
import { parseSidSource } from "../../src/sidsource.ts";
import { expectedSchedule } from "../../src/audio/sidSourceFidelity.ts";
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

const SET = '{ note: "~", set: { cutoff: 900, resonance: 5, type: lowpass } }';
const ROUTED = `${PLAIN}, filtertable: [{ cutoff: 400, type: lowpass, resonance: 9, route: [1] }, { add: 8, frames: 200 }]`;

test("filter fields of a set count as a table that holds: they stay through the restart and end with the next note without a table", () => {
  // The same pattern in `tracks`, where no instrument has a filter table, and in a timeline.
  for (const song of [undefined, "timeline: [{ section: s, bars: 1, layers: { v1: p } }]"]) {
    const next = play(score({ instruments: { a: PLAIN }, voices: [`"C3", ${SET}, "E3", "~"`], song }), 20);
    assert.deepEqual(next.control.slice(13, 17), [0x41, 0x40, 0x40, 0x41]);
    assert.deepEqual(next.cutoff.slice(8, 16), times(8, 900));
    assert.deepEqual(next.route, [...times(8, 0), ...times(8, 1), ...times(4, 0)]);
    const rest = play(score({ instruments: { a: PLAIN }, voices: [`"C3", ${SET}, "-", "-"`], song }), 30);
    assert.deepEqual(rest.cutoff.slice(8), times(22, 900));
    assert.deepEqual(rest.resonance.slice(8), times(22, 5));
    assert.deepEqual(rest.route, [...times(8, 0), ...times(22, 1)]);
    assert.deepEqual(rest.mode, [...times(8, 0), ...times(22, 1)]);
  }
});

test("a set that names only some fields of a running filter table leaves the others to the table", () => {
  const change = (fields) => play(score({ instruments: { a: SWEEP }, voices: [`"C3", { note: "~", set: { ${fields} } }, "-"`] }), 24);
  const route = change("route: [1, 2]");
  assert.deepEqual(route.cutoff, ramp(24, 400, 8));
  assert.deepEqual(route.route, [...times(8, 1), ...times(16, 3)]);
  assert.deepEqual([route.mode, route.resonance], [times(24, 1), times(24, 9)]);
  // voice3_off is bit 7 of $D418, 8 in the upper half that holds the mode.
  const off = change("voice3_off: true");
  assert.deepEqual([off.cutoff, off.mode, off.route], [ramp(24, 400, 8), [...times(8, 1), ...times(16, 9)], times(24, 1)]);
  const both = change("route: [2], cutoff: 1200, resonance: 3, type: highpass");
  assert.deepEqual(both.cutoff, [...ramp(8, 400, 8), ...ramp(16, 1208, 8)]);
  assert.deepEqual([both.route, both.mode, both.resonance], [[...times(8, 1), ...times(16, 2)], [...times(8, 1), ...times(16, 4)], [...times(8, 9), ...times(16, 3)]]);
});

test("a filter table that names route goes on through the notes of its voice without a filter table", () => {
  const r = play(score({ instruments: { a: ROUTED.replace("[1]", "[1, 2]"), dry: PLAIN }, voices: ['"C3", "E3@dry", "-", "E3@dry", "C3"', '"C3@dry", "~", "~", "~", "~"'] }), 40);
  assert.deepEqual(r.control.slice(5, 9), [0x41, 0x40, 0x40, 0x41]);
  expectFilter({ ...r, cutoff: r.cutoff }, [...ramp(32, 400, 8), ...ramp(8, 400, 8)], { resonance: 9, route: 3, mode: 1 });
  // A table that loops: 400 for 2 calls, 600 for 3 calls.
  const loop = play(score({ instruments: { a: `${PLAIN}, filtertable: { loop: 0, steps: [{ cutoff: 400, type: lowpass, route: [1], frames: 2 }, { cutoff: 600, frames: 3 }] }`, dry: PLAIN }, voices: ['"C3", "E3@dry", "~", "~"'] }), 30);
  assert.deepEqual(loop.cutoff, Array.from({ length: 30 }, (_, i) => i % 5 < 2 ? 400 : 600));
});

test("a table without route ends with the next note also when another table of the score names route", () => {
  const r = play(score({ instruments: { a: SWEEP, dry: PLAIN, b: ROUTED }, voices: ['"C3", "E3@dry", "~"', '"-", "-", "C3@b"'] }), 24);
  assert.deepEqual([r.route, r.mode], [[...times(8, 1), ...times(8, 0), ...times(8, 1)], [...times(8, 1), ...times(8, 0), ...times(8, 1)]]);
});

test("a set without a type on a note without a filter table does not route the voice, and does not outlast the note", () => {
  for (const song of [undefined, "timeline: [{ section: s, bars: 1, layers: { v1: p } }]"]) {
    const r = play(score({ instruments: { a: PLAIN }, voices: ['"C3", { note: "~", set: { resonance: 3 } }, "-", "-"'], song }), 24);
    assert.deepEqual([r.route, r.mode, r.resonance.slice(8)], [times(24, 0), times(24, 0), times(16, 3)]);
  }
  // The held table of voice 1 gets the filter back with the next note of voice 2: 400 + 24 x 8 = 592.
  const r = play(score({ instruments: { a: ROUTED, dry: PLAIN }, voices: ['"C3", "~", "~", "~"', '"C3@dry", "~", { note: "~", set: { resonance: 3 } }, "E3@dry"'] }), 32);
  assert.deepEqual(r.cutoff.slice(24), ramp(8, 592, 8));
  assert.deepEqual(r.resonance, [...times(16, 9), ...times(8, 3), ...times(8, 9)]);
  // The fields that the set does not give are those of a new table and not those of voice 1: no mode, no voice routed.
  assert.deepEqual([r.route, r.mode], [[...times(16, 1), ...times(8, 0), ...times(8, 1)], [...times(16, 1), ...times(8, 0), ...times(8, 1)]]);
});

test("a route from set makes the table go on as well", () => {
  const r = play(score({ instruments: { a: SWEEP, dry: PLAIN }, voices: ['"C3", { note: "~", set: { route: [1, 3] } }, "E3@dry", "~"'] }), 32);
  assert.deepEqual([r.cutoff, r.route], [ramp(32, 400, 8), [...times(8, 1), ...times(24, 5)]]);
});

test("a table that has named a channel goes on after an empty route, and one that has named none ends", () => {
  // The set comes in call 8 and the next note in call 16. The sweep of 8 for each call never stops: 400 to 648.
  const r = play(score({ instruments: { a: ROUTED, dry: PLAIN }, voices: ['"C3", { note: "~", set: { route: [] } }, "E3@dry", { note: "~", set: { route: [2] } }'] }), 32);
  assert.deepEqual([r.cutoff, r.route, r.mode], [ramp(32, 400, 8), [...times(8, 1), ...times(16, 0), ...times(8, 2)], times(32, 1)]);
  // The same with a step of the table, and a table whose only route is empty.
  const step = (route) => play(score({ instruments: { a: `${PLAIN}, filtertable: [{ cutoff: 400, type: lowpass, route: ${route}, frames: 4 }, { cutoff: 600, route: [] }]`, dry: PLAIN }, voices: ['"C3", "E3@dry", "~"'] }), 24);
  assert.deepEqual([step("[1]").cutoff, step("[1]").route, step("[1]").mode], [[...times(4, 400), ...times(20, 600)], [...times(4, 1), ...times(20, 0)], times(24, 1)]);
  assert.deepEqual(step("[]").mode, [...times(8, 1), ...times(16, 0)]);
});

test("a set on a note without a filter table changes only its fields while the earlier table of the voice goes on", () => {
  const r = play(score({ instruments: { a: ROUTED, dry: PLAIN }, voices: ['"C3", "E3@dry", { note: "~", set: { resonance: 3 } }, { note: "~", set: { cutoff: 1200 } }'] }), 32);
  assert.deepEqual(r.cutoff, [...ramp(24, 400, 8), ...ramp(8, 1208, 8)]);
  assert.deepEqual([r.resonance, r.route, r.mode], [[...times(16, 9), ...times(16, 3)], times(32, 1), times(32, 1)]);
  // Without such a table the fields start a table that holds, also when another instrument of the score names route.
  const idle = play(score({ instruments: { a: ROUTED, dry: PLAIN }, voices: [`"C3@dry", ${SET}, "~", "C3"`] }), 32);
  assert.deepEqual(idle.cutoff.slice(8), [...times(16, 900), ...ramp(8, 400, 8)]);
  assert.deepEqual(idle.route, [...times(8, 0), ...times(24, 1)]);
});

test("set with filtertable on a note without one moves the filter of the voice to that table", () => {
  const r = play(score({ instruments: { a: ROUTED, dry: PLAIN, b: SECOND }, voices: ['"C3", "E3@dry", { note: "~", set: { filtertable: { use: b, step: 0 } } }, "~"'] }), 32);
  assert.deepEqual(r.cutoff, [...ramp(16, 400, 8), ...ramp(16, 1000, 2)]);
});

test("the expected changes of the sound contain the steps of a filter table after a release, and with route in the next notes", () => {
  // The cutoff jumps in call 12, in the second entry.
  const jump = (second, route, head) => expectedSchedule(parseSidSource(score({ head, instruments: { a: `${PLAIN}, filtertable: [{ cutoff: 400${route}, frames: 12 }, { cutoff: 900 }]`, dry: PLAIN }, voices: [`"C3", ${second}, "~", "~"`] })))
    .changes.some((seconds) => Math.abs(seconds * 50.1245 - 12) < 0.1);
  assert.deepEqual([jump('"-"', ""), jump('"E3@dry"', ", route: [1]"), jump('"E3@dry"', "")], [true, true, false]);
  assert.equal(jump('"-"', "", 'sids: [{ id: s, address: "$D400", filter: { owner: v1 } }]'), false);
});

test("a filter table that a set starts on a voice whose own one runs drives the filter", () => {
  // Voice 1 starts a table in call 0 and voice 2 a newer one in call 8. The set of call 16 starts the last one, on voice 1.
  const set = (table) => `{ note: "~", set: { filtertable: { use: ${table} } } }`;
  const head = "tables: { filtertable: { one: { steps: [{ cutoff: 300, route: [1], frames: 99 }] }, two: { steps: [{ cutoff: 1000 }, { add: 2, frames: 99 }] } } }";
  const result = play(score({ head, instruments: { a: ROUTED, dry: PLAIN }, voices: [`"C3@a", "~", ${set("one")}, "~"`, `"C3@dry", ${set("two")}, "~", "~"`] }), 32);
  assert.deepEqual(result.cutoff, [...ramp(8, 400, 8), ...ramp(8, 1000, 2), ...times(16, 300)]);
});

test("a table that goes on through a note without one takes the filter back from a newer table", () => {
  // In call 24 the table of voice 1 is at 400 + 24 x 8 = 592, in call 32 at 656.
  const newer = (one, two, n) => play(score({ instruments: { a: ROUTED, dry: PLAIN, b: SECOND }, voices: [one, two] }), n);
  const direct = newer('"C3", "E3@dry", "~", "~"', '"-", "-", "C3@b", "-"', 32);
  assert.deepEqual(direct.cutoff, [...ramp(16, 400, 8), ...ramp(8, 1000, 2), ...ramp(8, 592, 8)]);
  assert.deepEqual(direct.route, [...times(16, 1), ...times(8, 3), ...times(8, 1)]);
  const rested = newer('"C3", "-", "E3@dry", "~", "~"', '"-", "-", "-", "C3@b", "-"', 40);
  assert.deepEqual(rested.cutoff, [...ramp(24, 400, 8), ...ramp(8, 1000, 2), ...ramp(8, 656, 8)]);
});

test("of two filter tables that start in the same call, the one of the higher voice drives; both voices are filtered", () => {
  const r = play(score({ instruments: { a: SWEEP, b: SECOND }, voices: ['"C3", "~"', '"C3@b", "~"'] }), 14);
  expectFilter(r, ramp(14, 1000, 2), { resonance: 4, route: 3, mode: 2 });
  const swapped = play(score({ instruments: { a: SWEEP, b: SECOND }, voices: ['"C3@b", "~"', '"C3", "~"'] }), 14);
  expectFilter(swapped, ramp(14, 400, 8), { resonance: 9, route: 3, mode: 1 });
});

test("when a note without a filter table ends a table, an older held note or filter_env takes the filter; otherwise it is off", () => {
  const held = play(score({ instruments: { a: SWEEP, b: SECOND, dry: PLAIN }, voices: ['"C3", "~", "~"', '"-", "C3@b", "C3@dry"'] }), 24);
  assert.deepEqual(held.cutoff, [...ramp(8, 400, 8), ...ramp(8, 1000, 2), ...ramp(8, 528, 8)]);
  assert.deepEqual(held.route, [...times(8, 1), ...times(8, 3), ...times(8, 1)]);
  const head = "global_fx: { filter_env: { cutoff_base: 1200, sweep: 0, speed: 4, resonance: 5, type: highpass, voices: [2] } }";
  const env = play(score({ head, instruments: { a: SWEEP, dry: PLAIN }, voices: ['"C3", "E3@dry", "~"', '"C4@dry", "~", "~"'] }), 24);
  assert.deepEqual([env.cutoff, env.route], [[...ramp(8, 400, 8), ...times(16, 1200)], [...times(8, 1), ...times(16, 2)]]);
});

test("set: { gate: false } closes the gate, and the filter is not handed back", () => {
  const r = play(score({ instruments: { a: SWEEP, b: SECOND }, voices: ['"C3", "~", "~"', '"-", "C3@b", { note: "~", set: { gate: false } }'] }), 24, 2);
  assert.deepEqual(r.control.slice(8), [...times(8, 0x41), ...times(8, 0x40)]);
  assert.deepEqual(r.cutoff, [...ramp(8, 400, 8), ...ramp(16, 1000, 2)]);
});

test("two SIDs: a table with route goes on, and on a SID with filter.owner the filter holds", () => {
  const head = 'sids: [{ id: s, address: "$D400" }, { id: t, address: "$D420", filter: { owner: v4, route: [1, 2] } }]';
  const text = score({ head, instruments: { a: ROUTED, dry: PLAIN }, voices: ['"C3", "E3@dry", "-"'], song: 'tracks: { v1: { play: "p*4" }, v4: { play: "q*4" } }' })
    .replace("\ntracks:", '\n  - { id: 4, instrument: a, patterns: { q: { length: 0.25, groove: ["C3", "E3@dry", "-"] } } }\ntracks:');
  assert.deepEqual(play(text, 24, 1, 0xd400).cutoff, ramp(24, 400, 8));
  // The restart before the E3 begins in call 6; the last step is the one of call 5: 440.
  assert.deepEqual(play(text, 24, 1, 0xd420).cutoff, [...ramp(6, 400, 8), ...times(18, 440)]);
  // With regate there is no restart before the E3, which ends the table in call 8; the last step is the one of call 7: 456.
  const regate = text.replaceAll(PLAIN, `${PLAIN}, hard_restart: { frames: 0, regate: true }`);
  assert.deepEqual(play(regate, 24, 1, 0xd400).cutoff, ramp(24, 400, 8));
  assert.deepEqual(play(regate, 24, 1, 0xd420).cutoff, [...ramp(8, 400, 8), ...times(16, 456)]);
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

test("a table that goes on keeps its place among more than 226 instruments and 255 filter steps", () => {
  // The fillers are played on voice 3 before the notes. Each has its own table, so that the player needs instrument records
  // and pages of steps. The table of `a` changes in every call; 3 + 4 entries of 8 calls are compared.
  const steps = Array.from({ length: 40 }, (_, i) => `{ cutoff: ${300 + i * 7}${i ? "" : ", type: lowpass, route: [1]"} }`).join(", ");
  const filler = Object.fromEntries(Array.from({ length: 240 }, (_, i) => [`f${i}`, `${PLAIN.replace("1000", String(1001 + i))}, filtertable: [{ cutoff: ${i}, resonance: 1 }, { cutoff: ${i + 600} }]`]));
  // The longest table comes first and fills a page, so the table of `a` is not on the page of the notes without a table.
  filler.f0 = `${PLAIN}, filtertable: [${Array.from({ length: 250 }, (_, i) => `{ cutoff: ${1000 + i} }`).join(", ")}]`;
  const first = Object.keys(filler).map((name) => `"C3@${name}"`).join(", ");
  const text = score({
    instruments: { ...filler, a: `${PLAIN}, filtertable: [${steps}]`, dry: PLAIN }, tempo: "{ frames: [8], row: 0.25 }",
    voices: [`${Array(242).fill('"-"').join(", ")}, "C3", "E3@dry", "~", "C4@dry", "~"`, `${Array(247).fill('"-"').join(", ")}`, `${first}, ${Array(7).fill('"-"').join(", ")}`],
  });
  const at = 242 * 8;
  assert.deepEqual(play(text, at + 40).cutoff.slice(at), Array.from({ length: 40 }, (_, i) => 300 + i * 7));
});

// "A `set` of `cutoff`, `resonance`, `type`, `route` or `voice3_off` changes these values of the table that runs on its voice,
// and the table goes on from them." A step that holds does not take them back; the next step writes its own.
const HELD = `${PLAIN}, filtertable: [{ cutoff: 100, type: lowpass, resonance: 9, frames: 20 }, { add: 8, frames: 4 }, { cutoff: 700, type: highpass, frames: 4 }]`;

test("a set changes the values of a table step that holds, and the next steps go on from them", () => {
  // The set is in call 8. The step that holds ends after call 19; the ramp adds 8 to the set cutoff in calls 20 to 23, and
  // the step of call 24 names its own cutoff and type.
  const r = play(score({ instruments: { a: HELD }, voices: ['"C3", { note: "~", set: { cutoff: 500, resonance: 3, type: bandpass, route: [2] } }, "~", "~"'] }), 28);
  assert.deepEqual(r.cutoff, [...times(8, 100), ...times(12, 500), ...ramp(4, 508, 8), ...times(4, 700)]);
  assert.deepEqual(r.resonance, [...times(8, 9), ...times(20, 3)]);
  assert.deepEqual(r.mode, [...times(8, 1), ...times(16, 2), ...times(4, 4)]);
  assert.deepEqual(r.route, [...times(8, 1), ...times(20, 2)]);
});

test("a set of voice3_off changes a table step that names it and holds", () => {
  const r = play(score({ instruments: { a: `${PLAIN}, filtertable: [{ cutoff: 100, type: lowpass, voice3_off: false, frames: 99 }]` },
    voices: ['"C3", { note: "~", set: { voice3_off: true } }'] }), 16);
  assert.deepEqual(r.mode, [...times(8, 1), ...times(8, 9)]);
});
