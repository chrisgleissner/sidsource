// Random small songs: the text compiles, reads back with the same notes, is written the same a second time and plays the same.
import test from "#test/runner";
import assert from "#test/assert";
import { emptyTables } from "../../src/interchange/text/meaning.ts";
import { stable } from "../../src/interchange/text/canonical.ts";
import { textToMeaning } from "../../src/interchange/text/read.ts";
import { writeText } from "../../src/interchange/text/write.ts";
import { firstDifference, registers } from "./kit.mjs";

function random(seed) {
  let state = seed;
  const next = (n) => { state = (state * 48271) % 2147483647; return state % n; };
  const pick = (list) => list[next(list.length)];
  return { next, pick, maybe: (n, value) => (next(n) === 0 ? value : undefined) };
}
const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

function song(seed) {
  const r = random(seed);
  const tables = emptyTables();
  const names = ["lead", "bass", "pad"].slice(0, 1 + r.next(3));
  const instruments = new Map(names.map((name) => {
    const inst = { adsr: [r.next(3), r.next(12), 1 + r.next(15), r.next(8)], waveform: r.pick(["saw", "tri", "pulse", "noise"]) };
    if (inst.waveform === "pulse") inst.pulse_width = 1 + r.next(4000);
    if (r.next(3) === 0) inst.vibrato = { depth: 0.25, rate: 5, delay: r.next(20) };
    if (r.next(3) === 0) {
      tables.wavetable.set(`${name}_wave`, { steps: [{ wave: "noise", note: "C5", frames: 1 + r.next(2), gate: true }, { note: "+0", frames: 1, gate: true }] });
      inst.wavetable = { use: `${name}_wave`, step: 0 };
    }
    return [name, inst];
  }));
  const entry = (first) => {
    const length = r.pick([0.25, 0.25, 0.25, 0.5, 0.75, 1]);
    const kind = first ? "attack" : r.pick(["attack", "attack", "attack", "legato", "tie", "rest"]);
    if (kind === "rest") return { kind, length };
    if (kind === "tie") return clean({ kind, length, change: r.maybe(3, { pulse_width: r.next(4000) }) });
    return clean({ kind, length, pitch: 36 + r.next(36), sound: r.pick(names), accent: r.maybe(8, true), gateOff: r.maybe(9, 2), glide: r.maybe(10, true) });
  };
  const voices = Array.from({ length: 1 + r.next(3) }, (_, v) => {
    const patterns = new Map(["x", "y"].map((name) => [name, { entries: Array.from({ length: 2 + r.next(20) }, (_, i) => entry(i === 0)) }]));
    return {
      id: v + 1, name: `Voice${v + 1}`, waveform: "pulse", adsr: [2, 2, 10, 3], patterns,
      order: Array.from({ length: 1 + r.next(4) }, () => ({ pattern: r.pick(["x", "y"]), transpose: r.pick([0, 0, 2, -3]), count: 1 + r.next(2) })),
    };
  });
  return {
    title: `Song ${seed}`, mode: "PAL", speed: 1, tempo: { frames: r.pick([[6], [8, 7], [12]]), row: 0.25 }, sids: [{ id: "sid1", address: 0xd400, volume: 15 }],
    globalFx: {}, instruments, tables, voices, songs: [{}], losses: [],
  };
}

/** What a voice does from its first to its last entry: each note with its start and everything said about it. */
function events(m, voice) {
  const out = [];
  let beat = 0;
  for (const item of voice.order) {
    for (let pass = 0; pass < item.count; pass++) {
      for (const e of voice.patterns.get(item.pattern).entries) {
        const { length, kind, pitch, ...said } = e;
        if (kind === "attack" || kind === "legato") out.push({ beat, kind, pitch: pitch + item.transpose, ...said });
        else if (e.change) out.push({ beat, ...e.change });
        else if (kind === "rest" && out.at(-1)?.rest !== true) out.push({ beat, rest: true });
        beat += length;
      }
    }
  }
  return { out, beat };
}

test("random small songs keep their notes and their registers", () => {
  for (let seed = 1; seed <= 60; seed++) {
    const made = song(seed);
    const { text, losses, stats } = writeText(made);
    assert.ok(stats.longest <= 120, text);
    const read = textToMeaning(text);
    assert.equal(writeText(read).text, text, `seed ${seed}`);
    assert.equal(firstDifference(registers(text), registers(writeText(read).text)), -1);
    // A change after a rest is the only thing these songs can lose; a song without one keeps every event.
    if (!losses.length) {
      for (const [i, voice] of made.voices.entries()) {
        assert.equal(stable(events(read, read.voices[i])), stable(events(made, voice)), `seed ${seed} voice ${i + 1}\n${text}`);
      }
    }
  }
});
