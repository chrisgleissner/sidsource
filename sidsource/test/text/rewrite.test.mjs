// A written score is another text of the same music. Generated scores with what a rewrite can get wrong (bars of
// silence, transpositions, several songs, short rows, patterns that repeat) play the same registers after it.
import test from "#test/runner";
import assert from "#test/assert";
import { textToMeaning } from "../../src/interchange/text/read.ts";
import { writeText } from "../../src/interchange/text/write.ts";
import { firstDifference, registers } from "./kit.mjs";

let seed = 20270101;
const random = (n) => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return Math.floor((seed / 2 ** 32) * n);
};
const pick = (list) => list[random(list.length)];

const PHRASES = ["C4 E4 G4 E4", "D4 F#4 A4 F#4", "C4 - G4 ~", "G3 A3 B3 D4", "- C4 C4 -"];

function pattern(previous) {
  // Equal and transposed patterns are the ones that a rewrite joins.
  if (previous.length && random(3) === 0) return pick(previous);
  const transpositions = pick(["", "", "transpositions: [0, 5], ", "transpositions: [7], ", "transpositions: [0, 0, -3], "]);
  return `{ length: ${pick([0.5, 1])}, ${transpositions}groove: "${pick(PHRASES)}" }`;
}

/** A play list of the patterns, with repeats, transpositions and, where it may, bars of silence. */
const play = (names) => Array.from({ length: 2 + random(4) }, () =>
  random(5) === 0 ? "-" : `${pick(names)}${pick(["", "", "+2", "-5"])}${pick(["", "", "*2", "*3"])}`).join(" ");

function score(form) {
  const patterns = [];
  for (let i = 0; i < 3; i++) patterns.push(pattern(patterns));
  const names = ["a", "b", "c"];
  const tempo = form === "tracks" ? pick(["125", "{ frames: [1] }", "{ frames: [2] }", "{ frames: [1, 2] }", "{ frames: [3, 2] }"]) : pick(["125", "96"]);
  const section = () => `{ ${pick(["", "section: x, ", "section: y, "])}bars: ${pick([1, 2, 4])}, layers: { v1: "${play(names)}" } }`;
  const timeline = () => `[${Array.from({ length: 1 + random(3) }, section).join(", ")}]`;
  const body = form === "tracks" ? `tracks: { v1: { play: "${play(names)}", loop_to: ${1 + random(2)} } }`
    : form === "songs" ? `songs:\n  - { name: A, timeline: ${timeline()} }\n  - { name: B, tempo: 90, timeline: ${timeline()} }`
      : `timeline: ${timeline()}`;
  return `sidsource: 1.8
title: Generated
tempo: ${tempo}
instruments:
  lead: { waveform: saw, adsr: [1, 6, 10, 4] }
voices: [{ id: 1, instrument: lead, patterns: { ${names.map((name, i) => `${name}: ${patterns[i]}`).join(", ")} } }]
${body}
`;
}

test("the written score of a generated score plays the same registers", () => {
  for (let i = 0; i < 18; i++) {
    const form = ["tracks", "timeline", "songs"][i % 3];
    const text = score(form);
    const written = writeText(textToMeaning(text));
    assert.deepEqual(written.losses, [], text);
    for (const song of form === "songs" ? [0, 1] : [0]) {
      const options = { song, limit: 600, extra: 100 };
      assert.equal(firstDifference(registers(text, options), registers(written.text, options)), -1, `${text}\n${written.text}`);
    }
    assert.equal(writeText(textToMeaning(written.text)).text, written.text, text);
  }
});

// A change where no note sounds has no text that compiles, so no generated score holds one. Here it is put into the
// meaning, as an importer does; the notes must be those of the same meaning with a rest in that place.
test("a change at the start of a repeated pattern moves no note", () => {
  for (let i = 0; i < 12; i++) {
    const text = score("timeline");
    const notes = (first) => {
      const m = textToMeaning(text);
      for (const p of m.voices[0].patterns.values()) p.entries = [{ ...first }, ...p.entries, { kind: "rest", length: 0.5 }];
      const written = writeText(m).text;
      return { written, frequencies: registers(written, { limit: 900, extra: 0 }).map((r) => r.slice(0, 4)) };
    };
    const rest = notes({ kind: "rest", length: 0.5 });
    const change = notes({ kind: "tie", length: 0.5, change: { volume: 7 } });
    assert.equal(firstDifference(rest.frequencies, change.frequencies), -1, `${text}\n${change.written}`);
  }
});
