// SID-Wizard to SID-Wizard through the tracker project model (doc/design/tracker-project.md). The corpus, generated seeds
// and a hand-built module are converted; the project reader of the verifier and, with SIDSOURCE_SIDWIZARD_DIR and 64tass,
// SID-Wizard's own player compare the files.
import test from "#test/runner";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runCli } from "../src/cli.ts";
import { convert } from "../src/interchange/convert.ts";
import { parseSwm } from "../src/interchange/swm.ts";
import { projectProblems } from "../src/interchange/project/model.ts";
import { readSidWizardProject as read, writeSidWizardProject as write } from "../src/interchange/project/sidwizard.ts";
import { compareProject } from "../src/verify/native/project/compare.ts";
import { verifyConversion } from "../src/verify/native/verifyConversion.ts";
import { corpus } from "./corpus/build.mjs";
import { generate } from "./corpus/generator.mjs";
import { buildSwm } from "./helpers/swmKit.mjs";
import { skipUnless, toolPath } from "./helpers/differentialTools.mjs";

const SIDWIZARD = toolPath("SIDSOURCE_SIDWIZARD_DIR");
const env = { PATH: process.env.PATH, SIDSOURCE_SIDWIZARD_DIR: SIDWIZARD };
const assembler = (process.env.PATH ?? "").split(path.delimiter).some((dir) => dir && fs.existsSync(path.join(dir, "64tass")));
const noPlayer = skipUnless("SIDSOURCE_SIDWIZARD_DIR", assembler && fs.existsSync(path.join(SIDWIZARD, "native/sources/exporter.asm")), "SID-Wizard sources or 64tass not found");
const SEEDS = Number(process.env.SIDSOURCE_PROJECT_SEEDS ?? 40);
const songs = () => [
  ...corpus(["sidwizard"]).map((c) => [c.id, c.bytes]),
  ...Array.from({ length: SEEDS }, (_, i) => [`seed ${i + 1}`, generate(i + 1, ["sidwizard"]).bytes]),
];
const options = { inputName: "in.swm", to: "swm" };

/** An instrument with a hard restart of two calls, a vibrato of type 1, tables with a repeat, a chord row and jumps. */
const LEAD = () => {
  const wave = [0x41, 0x00, 0xff, 0x02, 0x80, 0xff, 0x21, 0x7f, 0x03, 0xfe, 16, 0x00, 0xff];
  const pulse = [0x88, 0x00, 0x00, 0x20, 0xf0, 0x05, 0xfe, 16 + wave.length + 3, 0x00, 0xff];
  const filter = [0x9f, 0x40, 0x87, 0x10, 0x02, 0x00, 0xff];
  const data = [
    0x56, 0x12, 0x34, 0x09, 0xa8, 0x23, 0x05, 0x41, 1, 0xf4, 16 + wave.length, 16 + wave.length + pulse.length, 16 + 6, 0, 0, 0x09,
    ...wave, ...pulse, ...filter,
  ];
  return { name: "LEAD    ", data };
};
/** Two patterns: a note with a delay, a legato note and effects in each column. */
const HAND = () => buildSwm({
  speed: 2,
  seqs: [[0x91, 0xa9, 0x01, 0xb4, 0x02, 0xff, 0x00], [0x02, 0xfe], [0xfe]],
  patterns: [
    { packed: [0xb1, 0x81, 0x1e, 0x02, 0xb3, 0x3f, 0x80, 0xd5, 0x03, 0x40, 0x7e], unpacked: 11, rows: 4 },
    { packed: [0x80, 0x80, 0x12, 0x01, 0xe0, 0x56, 0x00, 0x00], unpacked: 8, rows: 4 },
  ],
  instruments: [LEAD()],
  chords: [0x00, 0x04, 0x07, 0x7f],
  tempo: [0x06, 0x84],
  subtunes: [[0x07, 0x85]],
});

test("the corpus and generated seeds are converted through the project and keep every element", async () => {
  for (const [id, bytes] of [...songs(), ["hand-built", HAND()]]) {
    const result = await convert(bytes, options);
    assert.deepEqual(result.chain, ["read:sidwizard", "project", "write:sidwizard"], id);
    assert.deepEqual(result.losses, [], id);
    const checked = compareProject({ format: "sidwizard", bytes }, { format: "sidwizard", bytes: result.output });
    assert.equal(checked.status, "PASS", `${id}: ${JSON.stringify(checked.differences)}`);
  }
});

test("the model holds what the player does, in its units", () => {
  const project = read(HAND());
  assert.deepEqual(projectProblems(project), []);
  assert.deepEqual([project.callsPerFrame, project.rules, project.subtunes[0].tempo], [2, { commandCall: 2, instrumentWithoutNote: "tables", gateLeadFrom: "next" }, { cycle: [7, 5] }]);
  const [instrument] = project.instruments;
  assert.deepEqual([instrument.gateLead, instrument.waveSpeed, instrument.transpose, instrument.advance, instrument.start, instrument.gateOff],
    [2, 2, -12, { pulse: "call" }, { control: null, gate: null }, { wave: 2 }]);
  assert.deepEqual(instrument.restart, { gateOff: true, envelope: [1, 2, 3, 4], control: 0x18 });
  assert.deepEqual(instrument.vibrato, { shape: { depth: { unit: "exponential", index: 16 }, callsPerDirection: 3, firstCalls: 1, firstDirection: "up" }, delay: 6 });
  assert.deepEqual([instrument.tables.pulse.reset, instrument.tables.filter.reset, instrument.tables.chord], ["instrument", "note", { table: 0, position: 0 }]);
  const table = (kind) => project.tables.find((t) => t.id === instrument.tables[kind].table).entries;
  assert.deepEqual(table("wave")[1], { kind: "wave", wait: 0, hold: 2, control: null, pitch: "hold" });
  assert.deepEqual(table("wave")[2], { kind: "wave", wait: 0, control: 0x21, pitch: "chord", detune: 3 });
  assert.deepEqual(table("pulse"), [{ kind: "pulse", set: 0x800, calls: 1 }, { kind: "pulse", add: -16, calls: 32, idle: 1, track: 5 }, { kind: "jump", jump: 1 }]);
  assert.deepEqual(table("filter"), [{ kind: "filter", mode: 0x10, resonance: 15, set: 0x400, calls: 1, route: 7 }, { kind: "filter", add: 4, calls: 16, idle: 1 }]);

  const [first, second] = project.patterns;
  assert.deepEqual(first.rows[0], { note: { kind: "on", pitch: 48, restart: true }, instrument: 1, commands: [{ kind: "delay", calls: 2 }] });
  assert.deepEqual([first.rows[1].note.restart, first.rows[1].instrument], [false, undefined]);
  assert.deepEqual(first.rows[2], { note: { kind: "rest" }, commands: [{ kind: "envelope", sustain: 5 }, { kind: "portamento", rate: { unit: "exponential", index: 0x40 }, lasts: "note" }], columns: ["instrument", "effect"] });
  assert.deepEqual(second.rows[0].commands, [{ kind: "tempo", scope: "all", cycle: [6, 4], ref: { table: 1, position: 0 } }]);
  assert.deepEqual(project.subtunes[0].channels[0], {
    order: [{ pattern: 1, transpose: 1, repeat: 1, commands: [{ kind: "volume", value: 9 }] }, { pattern: 2, repeat: 1, commands: [{ kind: "tempo", scope: "voice", cycle: [4] }] }],
    loop: { entry: 0, from: "entry" },
  });
});

test("an edited note and a renamed instrument are written", () => {
  const project = read(HAND());
  project.patterns[0].rows[0].note = { kind: "on", pitch: 55, restart: true };
  project.instruments[0].name = { text: "BASS", raw: project.instruments[0].name.raw };
  const { bytes, classifications } = write(project);
  assert.deepEqual(classifications.filter((c) => c.classification !== "EXACT"), []);
  const written = parseSwm(bytes);
  assert.equal(written.patterns[0].rows[0].note, 56);
  assert.equal(written.instruments[0].name, "BASS");
  assert.equal(read(bytes).patterns[0].rows[0].note.pitch, 55);
});

test("an edited instrument is written from the model, and the model alone holds the module", () => {
  const project = read(HAND());
  const [instrument] = project.instruments;
  instrument.waveSpeed = 3;
  instrument.gateLead = 1;
  const edited = read(write(project).bytes).instruments[0];
  assert.deepEqual([edited.waveSpeed, edited.gateLead, edited.vibrato], [3, 1, instrument.vibrato]);
  // Without the spellings of the source the project reads back the same.
  const source = read(HAND());
  const model = read(write({ ...source, extras: source.extras.filter((e) => e.kind !== "sid-wizard-spelling") }).bytes);
  const music = ({ extras: _extras, ...rest }) => rest;
  assert.deepEqual(music(model), music(source));
});

test("a command that SID-Wizard does not have is left out and reported", () => {
  const project = read(HAND());
  project.patterns[1].rows[3].commands = [{ kind: "offset", value: 0x1234 }];
  const { bytes, classifications } = write(project);
  assert.deepEqual(read(bytes).patterns[1].rows[3].commands, []);
  const lost = classifications.find((c) => c.element === "pattern 2 row 3 offset");
  assert.equal(lost.classification, "UNSUPPORTED");
  assert.match(lost.effect, /the frequency is not written/);
});

/** Every run of the player assembles the exporter, so it gets every tenth song. */
const played = () => [...songs().filter(([id], i) => i % 10 === 0 || id === "filters/route-three-voices"), ["hand-built", HAND()]];

/** `sidwave convert --lossless --require register:call` in a directory of its own. */
async function lossless(bytes) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "project-swm-"));
  fs.writeFileSync(path.join(cwd, "in.swm"), bytes);
  const err = [];
  const code = await runCli(["convert", "in.swm", "out.swm", "--verify-native", "--require", "register:call", "--lossless", "--report", "report.json"],
    { cwd, env, out: () => {}, err: (t) => err.push(t), outBytes: () => {} });
  const report = JSON.parse(fs.readFileSync(path.join(cwd, "report.json"), "utf8"));
  fs.rmSync(cwd, { recursive: true, force: true });
  return { code, err: err.join(""), statuses: ["project", "musical", "register"].map((g) => report.guarantees[g].status) };
}

test("SID-Wizard's player: corpus projects and seeds convert losslessly", { skip: noPlayer, timeout: 600_000 }, async () => {
  for (const [id, bytes] of played()) {
    assert.deepEqual(await lossless(bytes), { code: 0, err: "", statuses: ["PASS", "PASS", "PASS"] }, id);
  }
});

test("SID-Wizard's player: the model without origin and spellings plays the same", { skip: noPlayer, timeout: 600_000 }, async () => {
  for (const [id, bytes] of played()) {
    const project = read(bytes);
    const bare = write({
      ...project,
      patterns: project.patterns.map(({ origin: _origin, ...p }) => p),
      extras: project.extras.filter((e) => e.kind !== "sid-wizard-spelling"),
    }).bytes;
    const report = await verifyConversion({ bytes: Buffer.from(bytes), format: "sidwizard", name: "a.swm" }, { bytes: Buffer.from(bare), format: "sidwizard", name: "b.swm" },
      { env, lossless: true, require: [{ guarantee: "register", level: "call" }] });
    assert.deepEqual(["musical", "register"].map((g) => report.guarantees[g].status), ["PASS", "PASS"], `${id}: ${JSON.stringify(report.guarantees)}`);
  }
});
