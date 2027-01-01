// The offsets of `filter_mod` and of a section act on the cutoff while a filter table runs.
import test from "#test/runner";
import assert from "#test/assert";
import { playDoc } from "./helpers/sidSourceEmulator.mjs";

const cutoff = (calls) => calls.map(({ regs }) => (regs[0x15] & 7) | (regs[0x16] << 3));

// One call is one frame and a row lasts 8 calls, so a beat lasts 32 calls. The table writes 400, 408, 416 and so on.
const score = ({ route = "", fx = "", form = "timeline: [{ bars: 1, layers: { v1: p } }]", sids = "" }) => `sidsource: "1.8"
title: Offsets on a filter table
tempo: { frames: [8], row: 0.25 }
player: { soft_start: false }
${sids}instruments: { l: { waveform: saw, adsr: [0, 6, 10, 2], filtertable: [{ cutoff: 400${route} }, { add: 8, frames: 200 }] } }
voices: [{ id: 1, instrument: l, patterns: { p: { length: 4, groove: "C3"${fx} } } }]
${form}
`;
const section = (filter) => `sections: { s: { bars: 1, layers: { v1: p }, filter: ${filter} } }\ntimeline: [s]`;

for (const [name, route] of [["the routing of the player", ""], ["a route step", ", route: [1]"]]) {
  test(`a section filter offsets the cutoff of a filter table and replaces its resonance, with ${name}`, () => {
    const { calls } = playDoc(score({ route, form: section("{ cutoff: 100, resonance: 3 }") }), 12);
    assert.deepEqual(cutoff(calls), [500, 508, 516, 524, 532, 540, 548, 556, 564, 572, 580, 588]);
    assert.deepEqual(calls.map(({ regs }) => regs[0x17]), Array(12).fill(0x31));
  });
}

test("a section offset below the table value is clamped at 0, and one above it at 2047", () => {
  assert.deepEqual(cutoff(playDoc(score({ form: section("{ cutoff: -420 }") }), 5).calls), [0, 0, 0, 4, 12]);
  assert.deepEqual(cutoff(playDoc(score({ form: section("{ cutoff: 1640 }") }), 4).calls), [2040, 2047, 2047, 2047]);
});

test("the filter_mod ramp goes on and is added while a filter table drives the filter", () => {
  // 160 over 0.25 beats, 8 calls: 20 more in each call, then it holds.
  const { calls } = playDoc(score({ fx: ", fx: { filter_mod: { sweep: 160, beats: 0.25 } }" }), 12);
  assert.deepEqual(cutoff(calls), [400, 428, 456, 484, 512, 540, 568, 596, 624, 632, 640, 648]);
});

test("the offsets also act on the SID without an owner next to a SID with one", () => {
  const source = `sidsource: "1.8"
title: Offsets beside an owner
tempo: { frames: [8], row: 0.25 }
player: { soft_start: false }
sids:
  - { id: sid1, address: "$D400", filter: { owner: v1 } }
  - { id: sid2, address: "$D420" }
instruments: { l: { waveform: saw, adsr: [0, 6, 10, 2], filtertable: [{ cutoff: 400 }, { add: 8, frames: 200 }] } }
voices:
  - { id: 1, instrument: l, patterns: { p: { length: 4, groove: "C3" } } }
  - { id: 4, instrument: l, patterns: { q: { length: 4, groove: "C3" } } }
sections: { s: { bars: 1, layers: { v1: p, v4: q }, filter: { cutoff: 100 } } }
timeline: [s]
`;
  const { calls } = playDoc(source, 3);
  assert.deepEqual(cutoff(calls), [500, 508, 516]);
  assert.deepEqual(calls.map(({ regs }) => (regs[0x35] & 7) | (regs[0x36] << 3)), [500, 508, 516]);
});
