// What the exports keep and what they report: the fixes behind test/exportLossGuard.test.mjs. All scores are original test
// material. Expected register values and pitches are computed by hand from the score.
import fs from "node:fs";
import test from "#test/runner";
import assert from "#test/assert";
import { parseMidi } from "midi-file";
import { convert } from "../src/interchange/convert.ts";
import { parseFurnace } from "../src/interchange/furnace.js";
import { furnaceAdapter } from "../src/verify/native/adapters/furnace.ts";
import { skipUnless } from "./helpers/differentialTools.mjs";
import { driverOptions } from "./helpers/convertMatrix.mjs";
import { CASES, score } from "./helpers/exportLossCases.mjs";

const run = (doc, to) => convert(Buffer.from(JSON.stringify(doc)), { from: "sidsource", to, ...driverOptions(to) });
const named = (name) => { const item = CASES.find((c) => c.name === name); assert.ok(item, name); return score(...item.base, item.mutate); };
const messages = async (doc, to) => (await run(doc, to)).losses.map((l) => l.message);

const regdump = process.env.FURNACE_REGDUMP;
const skip = skipUnless("FURNACE_REGDUMP", Boolean(regdump) && fs.existsSync(regdump), "FURNACE_REGDUMP does not name furnace-regdump");

/** The values that the Furnace player writes to one SID register, in order. */
async function registerWrites(doc) {
  const { output } = await run(doc, "furnace");
  const capture = await furnaceAdapter.capture(output, { env: process.env });
  const execution = capture.subtunes[0].execution;
  return (register) => {
    const values = [];
    for (let i = 0; i < execution.register.length; i++) if (execution.register[i] === register) values.push(execution.value[i]);
    return values;
  };
}

test("a Furnace module loads the pulse width of the instrument", { skip }, async () => {
  const writes = await registerWrites(score((d) => { d.instruments.a.pulse_width = 0x345; }));
  assert.ok(writes(2).includes(0x45), "pulse width, low byte");
  assert.ok(writes(3).includes(0x03), "pulse width, high byte");
});

test("a Furnace module writes set on a tie to the SID", { skip }, async () => {
  const writes = await registerWrites(named("set.adsr"));
  // adsr [0, 0, 3, 9] is $00 in the attack/decay register and $39 in the sustain/release register.
  assert.ok(writes(6).includes(0x39), "sustain/release of the set");
});

test("a Furnace module has more than one effect column where a row needs it", async () => {
  const { output } = await run(named("set.adsr"), "furnace");
  const cells = [...parseFurnace(output).patterns.values()].flatMap((rows) => [...rows.values()]);
  assert.ok(cells.some((cell) => cell.fx.some((e) => e.code === 0x20) && cell.fx.some((e) => e.code === 0x21)));
});

test("a MIDI file keeps note cents as pitch bend", async () => {
  const { output } = await run(named("note cents"), "midi");
  const bends = parseMidi(output).tracks.flat().filter((e) => e.type === "pitchBend").map((e) => e.value + 8192);
  // 35 cents of a bend range of 12 semitones: 8192 + 0.35 / 12 * 8192 = 8430.9.
  assert.ok(bends.includes(8431), `bend values ${bends.join(", ")}`);
});

test("MusicXML keeps note cents as a fractional alter", async () => {
  const { output } = await run(named("note cents"), "musicxml");
  assert.match(Buffer.from(output).toString("utf8"), /<alter>0\.35<\/alter>/);
});

test("an SWM export reports the losses of the event export", async () => {
  const doc = named("further songs");
  assert.ok((await messages(doc, "sidwizard")).some((m) => /subtune/.test(m)));
  const detuned = score((d) => { d.voices[0].detune = 25; });
  assert.ok((await messages(detuned, "sidwizard")).some((m) => /detune and note cents of \d+ note/.test(m)));
});

test("MIDI, MusicXML and BASIC report the subtunes they drop", async () => {
  for (const to of ["midi", "musicxml", "basic"]) {
    const losses = (await run(named("further songs"), to)).losses.filter((l) => l.code === "songs.dropped");
    assert.deepEqual(losses.map((l) => l.count), [1], to);
  }
});

test("the sampler section is reported by every export", async () => {
  const { unheldLosses } = await import("../src/interchange/unheld.ts");
  const doc = { song: { title: "", mode: "PAL" }, sids: [{ id: 1, address: 0xd400 }], instruments: {}, sampler: {}, voices: [], timeline: [] };
  const exported = { song: 0, voices: [], instruments: [] };
  for (const target of ["events", "midi", "musicxml", "basic", "goattracker", "sidwizard", "cheesecutter", "sf2", "furnace"]) {
    assert.ok(unheldLosses(doc, target, exported).some((l) => /sampler/.test(l.message)), target);
  }
});

test("a score without a feature has no loss that names it", async () => {
  const plain = score();
  for (const to of ["midi", "musicxml", "events", "goattracker", "sidwizard", "cheesecutter", "sf2", "furnace"]) {
    for (const message of await messages(plain, to)) {
      assert.doesNotMatch(message, /Pitch bend|glides|volume|copies|subtune|filter|[Pp]ulse width modulation|loop point|set\./, `${to}: ${message}`);
    }
  }
});

test("a song that should end and levels that are not stored count as lost, so that --strict refuses them", async () => {
  const severities = async (doc, to, code) => (await run(doc, to)).losses.filter((l) => l.code === code).map((l) => l.severity);
  const ends = score((d) => { d.end = { hold_beats: 1, release: true }; }), accents = named("accent"), strength = score((d) => { d.accent = 4; });
  for (const to of ["goattracker", "sidwizard", "cheesecutter", "sf2"]) {
    assert.ok((await severities(ends, to, "loop.restart")).includes("lost"), `${to}: end`);
    assert.deepEqual(await severities(accents, to, "volume.dropped"), ["lost"], `${to}: accented note`);
    assert.deepEqual(await severities(strength, to, "volume.dropped"), [], `${to}: accent without an accented note`);
  }
  assert.deepEqual(await severities(accents, "furnace", "volume.dropped"), ["lost"], "furnace: accented note");
  assert.deepEqual(await severities(strength, "furnace", "volume.dropped"), [], "furnace: accent without an accented note");
});
