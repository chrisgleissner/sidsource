// The probe of V15 in doc/conversion-guarantees.md: a copy of a project that plays one element that the song never
// reaches, run by the editor's own player.
import test from "#test/runner";
import assert from "node:assert/strict";
import fs from "node:fs";
import { verifyConversion } from "../src/verify/native/verifyConversion.ts";
import { compareMusical } from "../src/verify/native/compareMusical.ts";
import { captureExecution } from "../src/verify/native/execution.ts";
import { PROJECT_READERS } from "../src/verify/native/project/compare.ts";
import { BASE, C4, instrument, pattern, sng } from "./helpers/projectKit.mjs";
import { FORMATS, toolEnv } from "./corpus/formats.mjs";
import { instrument as neutral, pattern as rows, row, song } from "./corpus/spec.mjs";
import { skipUnless, toolPath } from "./helpers/differentialTools.mjs";

const noGt = skipUnless("GT2RELOC", fs.existsSync(toolPath("GT2RELOC")), "gt2reloc not found");

test("GoatTracker: renumbered unused instruments, patterns and tables are EQUIVALENT by probe", { skip: noGt }, async () => {
  const source = BASE();
  source.instruments.push(instrument("x", { ad: 0x33, wave: 5 }), instrument("y", { ad: 0x55 }));
  source.wave.push([0x81, 0x30], [0xff, 0]);
  source.patterns.push(pattern([[0, C4 + 7, 1]]), pattern([[1, C4 + 9, 2]]));
  const output = structuredClone(source);
  [output.instruments[2], output.instruments[3]] = [output.instruments[3], output.instruments[2]];
  [output.patterns[3], output.patterns[4]] = [output.patterns[4], output.patterns[3]];
  const report = await verifyConversion({ bytes: Buffer.from(sng(source)), format: "goattracker", name: "a.sng" },
    { bytes: Buffer.from(sng(output)), format: "goattracker", name: "b.sng" }, { env: toolEnv(), require: [{ guarantee: "project" }] });
  const { project } = report.guarantees;
  assert.equal(project.status, "PASS", JSON.stringify(project.differences));
  assert.equal(project.elements.UNKNOWN, undefined);
  assert.ok(project.elements.EQUIVALENT >= 4, JSON.stringify(project.elements));
});

/** Two instruments that differ in envelope and waveform, one pattern, and instrument 1 never played. */
const SONG = () => song({
  instruments: [neutral({ name: "one" }), neutral({ name: "two", ad: 0x5a, sr: 0x49, wave: [{ w: 0x11, s: 0 }] })],
  patterns: [rows(16, { 0: row(48, 0), 8: row(55, 0) })],
  voices: [[{ p: 0 }]],
});

const play = async (format, bytes) => {
  const project = await FORMATS[format].load(bytes);
  assert.equal(project.reason, undefined, project.message);
  const run = captureExecution(project.subtunes[0].image, { maxCalls: 30000 });
  assert.equal(run.failure, undefined, run.failure?.message);
  assert.ok(run.loop, "the probe copy loops");
  return run;
};

for (const [format, ids] of [["goattracker", ["instrument 1", "instrument 2"]], ["sidwizard", ["instrument 1", "instrument 2"]],
  ["cheesecutter", ["instrument 0", "instrument 1"]], ["sf2", ["instrument 0", "instrument 1"]]]) {
  const player = FORMATS[format];
  test(`${format}: a probe copy plays the element it names`, { skip: !(player.encodes() && player.plays()) && "player not available" }, async () => {
    const project = PROJECT_READERS[format](player.encode(SONG()));
    const [one, two, again] = await Promise.all([ids[0], ids[1], ids[0]].map((id) => play(format, project.probe(id))));
    const gates = (run) => {
      let n = 0, on = 0;
      for (let i = 0; i < run.first[run.calls + 1]; i++) {
        if (run.register[i] !== 4) continue;
        if (run.value[i] & 1 && !on) n++;
        on = run.value[i] & 1;
      }
      return n;
    };
    assert.ok(gates(one) >= 3, `${gates(one)} notes`);
    assert.equal(compareMusical([{ index: 1, alignment: 0, reference: one, candidate: again }]).status, "PASS");
    assert.equal(compareMusical([{ index: 1, alignment: 0, reference: one, candidate: two }]).status, "FAIL");
  });
}

/** Instruments that release in their wave table, so that the players differ in nothing but what a case changes. */
const release = (name, ad, wave, late) => neutral({ name, ad, sr: 0xfc, wave: [{ w: wave | 1, s: 0 }, { delay: 10 }, { w: wave & 0xfe, s: 0 },
  ...(late ? [...Array(20).fill({ delay: 15 }), { w: late, s: 0 }] : [])] });
const one = release("one", 0x09, 0x21), two = release("two", 0x5a, 0x11);
const tail = (late) => release("tail", 0x18, 0x21, late);
const music = (o) => song({ copyright: "", instruments: [one, two], ...o });
const patterns = () => [rows(16, { 0: row(48, 0), 8: row(55, 1) }), rows(16, { 0: row(50, 0) })];
const unused = (late) => music({ instruments: [one, two, tail(late)], patterns: patterns(), voices: [[{ p: 0 }, { p: 1 }]] });
const context = (second) => music({ patterns: [rows(8, { 0: row(48, 1) }), rows(8, { 0: row(55, second) })], voices: [[{ p: 0 }, { p: 1 }]] });
const held = (late) => music({ instruments: [one, tail(late)], patterns: [rows(32, { 0: row(48, 1) }), rows(32, { 0: row(50, 0) })],
  voices: [[{ p: 0 }, { p: 2 }, { p: 2 }, { p: 1 }]] });

for (const [name, source, output] of [
  ["an unused instrument that differs after 300 calls", unused(0x81), unused(0x11)],
  ["a note without instrument that now names another one", context(undefined), context(0)],
  ["a played instrument that differs in a note held over three patterns", held(0x81), held(0x11)],
]) {
  test(`V17: GoatTracker to SID-Wizard does not pass project for ${name}`, async () => {
    const report = await verifyConversion(
      { bytes: Buffer.from(FORMATS.goattracker.encode(source)), format: "goattracker", name: "a.sng" },
      { bytes: Buffer.from(FORMATS.sidwizard.encode(output)), format: "sidwizard", name: "b.swm" },
      { env: toolEnv(), require: [{ guarantee: "project" }] });
    assert.notEqual(report.guarantees.project.status, "PASS");
    assert.equal(report.guarantees.project.elements.UNSUPPORTED, undefined);
  });
}

for (const [count, status] of [[205, "PASS"], [208, "INCONCLUSIVE"]]) {
  test(`GoatTracker: renumbered unused instruments in a song of ${count} patterns are ${status}`, { skip: noGt }, async () => {
    const make = (swap) => {
      const s = BASE();
      s.instruments.push(instrument("x", { ad: 0x33 }), instrument("y", { ad: 0x55 }));
      while (s.patterns.length < count) s.patterns.push(pattern([[0, C4 + (s.patterns.length % 12), 1]]));
      s.subtunes[0][0] = s.patterns.map((_, i) => i);
      if (swap) [s.instruments[2], s.instruments[3]] = [s.instruments[3], s.instruments[2]];
      return { bytes: Buffer.from(sng(s)), format: "goattracker", name: "a.sng" };
    };
    const report = await verifyConversion(make(false), make(true), { env: toolEnv(), require: [{ guarantee: "project" }] });
    assert.equal(report.guarantees.project.status, status, JSON.stringify(report.guarantees.project.differences));
  });
}
