// Hand-written scores that use what a Meaning holds: read, written, read again, and played.
import test from "#test/runner";
import assert from "#test/assert";
import { textToMeaning } from "../../src/interchange/text/read.ts";
import { writeText } from "../../src/interchange/text/write.ts";
import { assertSame } from "./kit.mjs";

const score = (body, head = "tempo: 125") => `sidsource: "1.8"
title: Hand written
${head}
instruments:
  lead: { waveform: pulse, adsr: [1, 6, 10, 4], pulsetable: [{ set: 900 }, { add: 24, frames: 30 }, { add: -24, frames: 30 }, { jump: 1 }], vibrato: { depth: 0.3, rate: 5.5, delay: 12 } }
  bass: { waveform: saw, adsr: [0, 8, 9, 3], filtertable: { steps: [{ cutoff: 300, resonance: 9, type: lowpass }, { add: 4, frames: 100 }] } }
  kick: { adsr: [0, 9, 0, 0], wavetable: [{ wave: noise, note: C6 }, { wave: tri, note: E2, frames: 3 }], gate_off: 5 }
${body}`;

const SCORES = {
  "notes, rests, ties, slurs, glides, accents and bends": score(`voices:
  - id: 1
    instrument: lead
    patterns:
      a: { length: 0.5, groove: "C4 ~ - E4! (F4 G4 A4) /C5 | D5*3 - ~ E5 ~ C5@bass" }
      b: { groove: [{ note: C4, bend: { to: 2, frames: 6 } }, { note: E4, slide_from: C4 }, { note: G4, legato: true, portamento: 5 }, { note: C4, level: mp, gate_off: 4 }] }
timeline: [{ bars: 3, layers: { v1: "a b" } }]
`),
  "held-note changes, also of tables and the filter": score(`voices:
  - id: 1
    instrument: bass
    patterns:
      a: { groove: [C3, { note: "~", set: { cutoff: 900, route: [1] } }, { note: "~", set: { filtertable: { use: bass, step: 1 } } }, { note: G3, legato: true, set: { adsr: [0, 4, 4, 4], volume: 12 } }] }
timeline: [{ layers: { v1: a } }]
`),
  "a drum kit, patterns that transpose another and repeated sections": score(`kit: { k: kick }
voices:
  - id: 1
    instrument: bass
    patterns:
      a: { length: 0.5, groove: "C2 C3 G2 C3 C2 C3 G2 C3" }
      b: { length: 0.5, groove: "F2 F3 C3 F3 F2 F3 C3 F3" }
  - id: 2
    instrument: kick
    patterns:
      beat: { length: 0.5, groove: "k - k k! k - k -" }
sections:
  one: { layers: { v1: a, v2: beat } }
  two: { layers: { v1: b, v2: beat } }
timeline: [one, one, two, "one+3"]
loop_to: 3
`),
  "order lists of their own lengths with a loop place": score(`voices:
  - id: 1
    instrument: lead
    patterns:
      in: { groove: "C4 E4 G4 C5" }
      a: { groove: "D4 F4 A4 -" }
  - id: 2
    instrument: bass
    patterns:
      x: { groove: "C2 G2 C2" }
tracks:
  v1: { play: "in a*2 a+5", loop_to: 2 }
  v2: { play: "x - x*2", loop: false }
`),
  "a frame grid with a tempo for each section": score(`voices:
  - id: 1
    instrument: lead
    patterns:
      a: { length: 0.5, groove: "C4 D4 E4 F4 G4 A4 B4 C5" }
timeline:
  - layers: { v1: a }
  - { tempo: { frames: [8, 7] }, layers: { v1: a } }
  - layers: { v1: a }
`, "tempo: { frames: [6] }"),
};

for (const [name, text] of Object.entries(SCORES)) {
  test(`hand-written: ${name}`, () => { assertSame(text); });
}

test("a second writing of a written text is the same text", () => {
  for (const text of Object.values(SCORES)) {
    const once = writeText(textToMeaning(text)).text;
    assert.equal(writeText(textToMeaning(once)).text, once);
  }
});
