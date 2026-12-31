// The conversion through the tracker project model (doc/design/tracker-project.md). GoatTracker to GoatTracker keeps the
// whole project. The corpus, generated seeds and a hand-built song are converted; the project reader of the verifier and,
// with gt2reloc (GT2RELOC), GoatTracker's own player compare the files.
import test from "#test/runner";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runCli } from "../src/cli.ts";
import { convert } from "../src/interchange/convert.ts";
import { isDeepStrictEqual as equalTrackerData } from "../src/interchange/deepEqual.ts";
import { parseGoatTracker } from "../src/interchange/goattracker.ts";
import { readGoatTrackerProject as read, writeGoatTrackerProject as write } from "../src/interchange/project/goattracker.ts";
import { projectProblems, selectSubtune } from "../src/interchange/project/model.ts";
import { TARGET_CAPABILITIES } from "../src/interchange/project/capabilities.ts";
import { splitPatterns } from "../src/interchange/project/patterns.ts";
import { convertRate, equalTemperament, usedPitches } from "../src/interchange/project/rates.ts";
import { allocateTables } from "../src/interchange/project/tables.ts";
import { compareProject } from "../src/verify/native/project/compare.ts";
import { verifyConversion } from "../src/verify/native/verifyConversion.ts";
import { corpus } from "./corpus/build.mjs";
import { generate } from "./corpus/generator.mjs";
import { C4, instrument, pattern, sng } from "./helpers/projectKit.mjs";
import { gts } from "./helpers/gtFixtures.mjs";
import { skipUnless, toolPath } from "./helpers/differentialTools.mjs";

const GT2RELOC = toolPath("GT2RELOC");
const env = { PATH: process.env.PATH, GT2RELOC };
const noGt = skipUnless("GT2RELOC", fs.existsSync(GT2RELOC), `gt2reloc not found at ${GT2RELOC}`);
const SEEDS = Number(process.env.SIDSOURCE_PROJECT_SEEDS ?? 40);
const songs = () => [
  ...corpus(["goattracker"]).map((c) => [c.id, c.bytes]),
  ...Array.from({ length: SEEDS }, (_, i) => [`seed ${i + 1}`, generate(i + 1, ["goattracker"]).bytes]),
];
const options = { inputName: "in.sng", to: "goattracker" };

/** Two subtunes, transposition and repeats, a loop, table jumps, funk tempo, and an instrument, a pattern and a speed entry that nothing uses. */
const RICH = () => sng({
  title: "Rich", author: "Tester", copyright: "none",
  subtunes: [[[0xf2, 0, 0xd2, 1, 0xf0, 0], [2], [3]], [[1], [0xef, 1], [2]]],
  restarts: [2, 0, 0, 0, 0, 0],
  instruments: [
    instrument("lead", { vibrato: 0, speed: 1, delay: 4 }), instrument("bass", { wave: 3, pulse: 1, gate: 0x82 }),
    instrument("unused", { wave: 3, gate: 0x42, first: 0xfe }),
  ],
  wave: [[0x11, 0], [0xff, 1], [0x41, 0], [0x03, 0x0c], [0xf1, 1], [0xff, 3]],
  pulse: [[0x88, 0], [0x20, 0x10], [0xff, 2]],
  filter: [[0x90, 0xf7], [0x00, 0x40], [0x7f, 0xff], [0xff, 0]],
  speed: [[0x04, 0x20], [0x00, 0x30], [0x80, 0x02], [0x09, 0x06], [0x01, 0x01]],
  patterns: [
    pattern([[0, C4, 1, 0x0e, 4], [1, 0xbd, 0, 1, 2], [2, C4 + 4, 0, 3, 3], [3, 0xbd, 0, 0x0f, 0x86]]),
    pattern([[0, C4 - 12, 2], [2, 0xbe, 0, 8, 3], [3, 0xbf]]),
    pattern([[0, C4 - 24, 2, 0x0d, 0x0f]]),
    pattern([]),
    pattern([[0, C4 + 9, 1]]),
  ],
});

/** A GTUltra stereo song: six order lists for each subtune and the editor settings after the patterns. */
const STEREO = (played = 6, subtunes = [[[0], [1], [2], [1], [0], [2]]]) => {
  const mono = sng({
    title: "Two SIDs", author: "Tester", copyright: "", subtunes,
    instruments: [instrument("lead"), instrument("bass")], wave: [[0x11, 0], [0xff, 0]], pulse: [], filter: [], speed: [],
    patterns: [pattern([[0, C4, 1]]), pattern([[0, C4 - 24, 2]]), pattern([])],
  });
  const settings = Array.from({ length: 18 }, () => 0);
  settings[0] = 0x1f;
  settings[14] = played;
  return Uint8Array.from([...mono, ...settings]);
};

test("tracker comparison distinguishes missing data and compares byte views by content", () => {
  const bytes = Uint8Array.of(0xff, 0x20, 0x08, 0xff).subarray(1, 3);
  assert.equal(equalTrackerData({ bytes, order: [1, 2] }, { order: [1, 2], bytes: Uint8Array.of(0x20, 0x08) }), true);
  assert.equal(equalTrackerData(bytes, Uint8Array.of(0x20, 0x09)), false);
  assert.equal(equalTrackerData([, 2], [undefined, 2]), false);
  assert.equal(equalTrackerData({ repeat: undefined }, {}), false);
  assert.equal(equalTrackerData(new Map([[1, 2]]), new Map([[1, 3]])), false);
});

test("the corpus and generated seeds are converted through the project and keep every element", async () => {
  for (const [id, bytes] of songs()) {
    const result = await convert(bytes, options);
    assert.deepEqual(result.chain, ["read:goattracker", "project", "write:goattracker"], id);
    assert.deepEqual(result.losses, [], id);
    const checked = compareProject({ format: "goattracker", bytes }, { format: "goattracker", bytes: result.output });
    assert.equal(checked.status, "PASS", `${id}: ${JSON.stringify(checked.differences)}`);
  }
});

for (const [name, song] of [["a song with two subtunes and unused elements", RICH], ["a GTUltra stereo song", STEREO], ["a GTUltra song that plays three of its six channels", () => STEREO(3)]]) {
  test(`${name} keeps all of it, with and without the source bytes of its elements`, async () => {
    const bytes = song();
    const project = read(bytes);
    assert.deepEqual(projectProblems(project), []);
    assert.deepEqual((await convert(bytes, options)).output, bytes);
    const bare = structuredClone(project);
    for (const element of [...bare.patterns, ...bare.instruments, ...bare.tables, ...bare.subtunes.flatMap((s) => s.channels)]) delete element.origin;
    const checked = compareProject({ format: "goattracker", bytes }, { format: "goattracker", bytes: write(bare).bytes });
    assert.equal(checked.status, "PASS", JSON.stringify(checked.differences));
  });
}

test("the model holds values in the units of the source", () => {
  const project = read(RICH());
  assert.equal(project.subtunes.length, 2);
  assert.deepEqual(project.subtunes[0].channels[0].order, [{ pattern: 0, transpose: 2, repeat: 1 }, { pattern: 1, repeat: 3 }, { pattern: 0, transpose: 0, repeat: 1 }]);
  assert.deepEqual(project.subtunes[0].channels[0].loop, { entry: 1, from: "entry" });
  assert.deepEqual(project.instruments.map((i) => [i.name.text, i.restart, i.start]).at(-1), ["unused", { gateOff: false, envelope: "player", control: null }, { control: null, gate: false }]);
  assert.deepEqual(project.patterns[0].rows.map((r) => r.commands[0]), [
    { kind: "tempo", scope: "all", cycle: [9, 6], ref: { table: 3, position: 3 } },
    { kind: "slide", direction: "up", rate: { unit: "register", value: 0x30 }, lasts: "row", ref: { table: 3, position: 1 } },
    { kind: "portamento", rate: { unit: "semitone", shift: 2 }, lasts: "row", ref: { table: 3, position: 2 } },
    { kind: "tempo", scope: "voice", cycle: [6] },
  ]);
  assert.deepEqual(project.instruments[0].vibrato, { shape: { depth: { unit: "register", value: 0x20 }, callsPerDirection: 6, firstCalls: 3, firstDirection: "up" }, ref: { table: 3, position: 0 }, delay: 3 });
  assert.deepEqual(project.tables[0].entries.slice(3, 6), [
    { kind: "wave", wait: 3, control: null, pitch: { rel: 12 } },
    { kind: "command", command: { kind: "slide", direction: "up", rate: { unit: "register", value: 0x420 }, lasts: "row", ref: { table: 3, position: 0 } } },
    { kind: "jump", jump: 2 },
  ]);
});

test("an edited project is written from the model", () => {
  const bytes = RICH();
  const project = read(bytes);
  project.patterns[0].rows[2].note = { kind: "on", pitch: 55 };
  project.instruments[1].name = { ...project.instruments[1].name, text: "renamed" };
  project.subtunes[1].channels[0].order[0].transpose = 3;
  // A speed that no entry holds gets an entry of its own; the shared one keeps its value.
  project.patterns[0].rows[1].commands[0].rate = { unit: "register", value: 0x55 };
  const before = parseGoatTracker(bytes), after = parseGoatTracker(write(project).bytes);
  assert.equal(after.patterns[0][8], 0x60 + 55);
  assert.equal(after.instruments[2].name, "renamed");
  assert.deepEqual([...after.songs[1][0]], [0xf3, 1, 0xff, 0]);
  assert.equal(after.patterns[0][7], 6);
  assert.deepEqual([after.ltable[3][5], after.rtable[3][5], after.rtable[3][1]], [0, 0x55, 0x30]);
  assert.deepEqual([after.patterns.length, after.instrumentCount, after.songs.length], [before.patterns.length, before.instrumentCount, before.songs.length]);
  assert.deepEqual(after.patterns[1], before.patterns[1]);
});

test("a project with a reference to nothing is refused", () => {
  const project = read(RICH());
  project.subtunes[0].channels[1].order[0].pattern = 99;
  assert.throws(() => write(project), /names pattern 99/);
});

test("--song, --title and --voices change the conversion; an older version is reported", async () => {
  const bytes = RICH();
  const one = await convert(bytes, { ...options, song: 2, title: "Other" });
  const song = parseGoatTracker(one.output);
  assert.deepEqual([song.songs.length, song.name, song.patterns.length], [1, "Other", 5]);
  assert.deepEqual(one.losses.map((l) => [l.code, l.severity, l.count]), [["songs.dropped", "lost", 1]]);
  await assert.rejects(convert(bytes, { ...options, song: 3 }), /has 2 songs/);
  const two = await convert(bytes, { ...options, voices: 2 });
  assert.ok(two.chain.includes("plan:goattracker"));
  assert.match(two.notices.join(), /--voices: converted through the SIDSource score/);
  assert.deepEqual(two.losses.filter((loss) => loss.code === "songs.dropped").map((loss) => [loss.severity, loss.count]), [["lost", 1]]);
  await assert.rejects(convert(bytes, { ...options, voices: 2, song: 3 }), /has 2 songs/);

  const verifiedProject = await convert(bytes, { ...options, verify: true });
  assert.deepEqual(verifiedProject.metrics.subtunes, { source: 1, output: 1, sourceCount: 2 });
  assert.match(verifiedProject.notices.join(), /--verify compared source subtune 1 of 2/);
  const old = await convert(gts("GTS3"), options);
  assert.deepEqual(old.losses.map((l) => [l.code, l.severity]), [["format.upgraded", "info"]]);
  const verified = await convert(gts(), { ...options, verify: true, keepScore: true });
  assert.ok(verified.score.length > 0);
  assert.equal(verified.metrics.available, true);
});

test("conversion through a score reports every dropped source subtune", async () => {
  for (const [song, to] of [[undefined, "sidsource"], [2, "midi"]]) {
    const result = await convert(RICH(), { from: "goattracker", to, song, verify: true });
    assert.deepEqual(result.losses.filter((loss) => loss.code === "songs.dropped").map((loss) => [loss.severity, loss.count]), [["lost", 1]]);
    assert.deepEqual(result.metrics.subtunes, { source: song ?? 1, output: 1, sourceCount: 2 });
  }
});

const classes = (output) => output.classifications.filter((c) => c.classification !== "EXACT").map((c) => [c.element, c.classification]);

test("two tables of one kind are placed one after the other, with their references moved", () => {
  const bytes = RICH();
  const project = read(bytes);
  const wave = project.tables[0];
  project.tables.push({ id: 9, kind: "wave", entries: [{ kind: "wave", wait: 0, control: 0x81, pitch: { rel: 0 } }, { kind: "jump", jump: 0 }] });
  project.instruments[1].tables.wave = { table: 9, position: 0 };
  const output = write(project);
  const after = read(output.bytes);
  const base = wave.entries.length;
  assert.deepEqual(after.tables[0].entries.slice(0, wave.entries.length), wave.entries);
  assert.deepEqual(after.tables[0].entries.slice(wave.entries.length), [{ kind: "wave", wait: 0, control: 0x81, pitch: { rel: 0 } }, { kind: "jump", jump: base }]);
  assert.deepEqual(after.instruments[1].tables.wave, { table: 0, position: base });
  assert.deepEqual(classes(output), [["wave table 9", "EQUIVALENT"], ["instrument 2", "EQUIVALENT"]]);
  const over = { ...project, tables: [...project.tables, { id: 10, kind: "wave", entries: Array.from({ length: 250 }, () => wave.entries[0]) }] };
  assert.throws(() => write(over), /wave tables have \d+ entries; the target holds 255/);
});

test("the classification states what the written file does not hold", () => {
  const project = read(RICH());
  project.patterns[0].rows[1].commands[0].lasts = "note";
  project.instruments[0].vibrato.shape = { ...project.instruments[0].vibrato.shape, firstDirection: "down", growth: 1 };
  project.instruments[1].waveSpeed = 2;
  project.tables.push({ id: 7, kind: "chord", entries: [{ kind: "chord", semitones: 4 }, { kind: "end" }] });
  const output = write(project);
  assert.deepEqual(classes(output), [["chord table", "UNSUPPORTED"], ["pattern 0", "APPROXIMATE"], ["instrument 1", "APPROXIMATE"], ["instrument 2", "APPROXIMATE"]]);
  assert.match(output.classifications.find((c) => c.element === "pattern 0").effect, /stops at another moment/);
});

test("a note that does not restart the instrument is written with an immediate portamento", () => {
  const project = read(RICH());
  project.patterns[4].rows[0].note.restart = false;
  delete project.patterns[4].origin;
  const output = write(project);
  assert.deepEqual(read(output.bytes).patterns[4].rows[0], { note: { kind: "on", pitch: project.patterns[4].rows[0].note.pitch, restart: false }, instrument: 1, commands: [{ kind: "portamento", rate: "immediate", lasts: "row" }] });
  assert.deepEqual(classes(output), [["pattern 4", "EQUIVALENT"]]);
});

test("a pattern that is longer than the target holds is split, and the order lists play the parts", () => {
  const project = read(RICH());
  const long = project.patterns[1];
  long.rows = Array.from({ length: 150 }, (_, i) => structuredClone(long.rows[i % long.rows.length]));
  delete long.origin;
  const { project: split, parts } = splitPatterns(project, 128);
  assert.deepEqual(parts.get(1), [1, 5]);
  assert.deepEqual(split.patterns.map((p) => [p.id, p.rows.length]).filter(([id]) => parts.get(1).includes(id)), [[1, 128], [5, 22]]);
  // The entry that played the pattern three times plays the two parts three times; the loop still starts there.
  assert.deepEqual(split.subtunes[0].channels[0].order.map((e) => e.pattern), [0, 1, 5, 1, 5, 1, 5, 0]);
  assert.deepEqual(split.subtunes[0].channels[0].loop, { entry: 1, from: "entry" });
  const output = write(project);
  assert.deepEqual(read(output.bytes).patterns[5].rows, long.rows.slice(128));
  assert.deepEqual(classes(output).filter(([element]) => element.startsWith("pattern")), [["pattern 1", "EQUIVALENT"]]);
});

test("--song takes the unplayed order lists of the song it selects", async () => {
  const bytes = STEREO(3, [[[0], [1], [2], [1], [1], [1]], [[1], [0], [2], [0], [2], [0]]]);
  const project = read(bytes);
  const lists = (p, subtune) => p.extras.filter((e) => e.kind === "unplayed-order-list" && e.subtune === subtune).map((e) => [e.channel, ...e.bytes]);
  assert.notDeepEqual(lists(project, 0), lists(project, 1));
  const two = await convert(bytes, { ...options, song: 2 });
  assert.deepEqual(lists(read(two.output), 0), lists(project, 1));
  assert.deepEqual(lists(selectSubtune(project, 1), 0), lists(project, 1));
});

test("the helpers for writers: allocation shares equal tables, rates carry their error at each pitch", () => {
  const step = { kind: "pulse", add: 1, calls: 4, next: 0 };
  const tables = [{ id: 1, kind: "pulse", entries: [step] }, { id: 2, kind: "pulse", entries: [{ kind: "pulse", set: 2048, calls: 1 }] }, { id: 3, kind: "pulse", entries: [step] }];
  const { entries, bases } = allocateTables(tables, "pulse", 64);
  assert.deepEqual([...bases], [[1, 0], [2, 1], [3, 0]]);
  assert.equal(entries.length, 2);
  // The player would run from a table without a jump or an end into the next one.
  const open = [{ id: 1, kind: "wave", entries: [{ kind: "wave", wait: 0, control: 65, pitch: "hold" }] }, { id: 2, kind: "wave", entries: [{ kind: "jump", jump: 0 }] }];
  assert.deepEqual(allocateTables(open, "wave", 8).entries.map((e) => [e.kind, e.jump]), [["wave", undefined], ["end", undefined], ["jump", 2]]);

  const frequencies = equalTemperament("PAL");
  const register = convertRate({ unit: "semitone", shift: 2 }, "register", [36, 48], frequencies);
  // An octave apart the source rate doubles; one register value is a third off at both.
  assert.ok(register.errors[0].error > 0.3 && register.errors[1].error < -0.3, JSON.stringify(register.errors));
  assert.ok(Math.abs(register.worst - 1 / 3) < 0.02);
  const semitone = convertRate({ unit: "register", value: (frequencies(49) - frequencies(48)) >> 2 }, "semitone", [48], frequencies);
  assert.deepEqual([semitone.rate, semitone.worst], [{ unit: "semitone", shift: 2 }, 0]);
  assert.deepEqual(usedPitches(read(STEREO())), [24, 48]);
  for (const target of Object.values(TARGET_CAPABILITIES)) {
    assert.ok(Object.values(target.sources).every((source) => source.length > 0), target.format);
    for (const table of target.commandTables) assert.ok(target.tables[table], `${target.format}: ${table}`);
  }
});

/** `sidwave convert --lossless --require register:call` in a directory of its own. */
async function lossless(bytes) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sidwave-project-"));
  fs.writeFileSync(path.join(dir, "in.sng"), bytes);
  const out = [], err = [];
  const code = await runCli(["convert", "in.sng", "out.sng", "--verify-native", "--require", "register:call", "--lossless", "--report", "report.json"],
    { cwd: dir, env, out: (t) => out.push(t), err: (t) => err.push(t), outBytes: () => {} });
  const report = JSON.parse(fs.readFileSync(path.join(dir, "report.json")));
  return { code, err: err.join(""), statuses: ["project", "musical", "register"].map((g) => report.guarantees[g].status) };
}

test("GoatTracker's player: every corpus project and seed converts losslessly", { skip: noGt, timeout: 600_000 }, async () => {
  for (const [id, bytes] of [...songs(), ["rich", RICH()]]) {
    assert.deepEqual(await lossless(bytes), { code: 0, err: "", statuses: ["PASS", "PASS", "PASS"] }, id);
  }
});

test("GoatTracker's player: the model without the source bytes plays the same", { skip: noGt, timeout: 600_000 }, async () => {
  for (const [id, bytes] of [...songs(), ["rich", RICH()]]) {
    const bare = read(bytes);
    for (const element of [...bare.patterns, ...bare.instruments, ...bare.tables, ...bare.subtunes.flatMap((s) => s.channels)]) delete element.origin;
    const report = await verifyConversion({ bytes: Buffer.from(bytes), format: "goattracker", name: "a.sng" }, { bytes: Buffer.from(write(bare).bytes), format: "goattracker", name: "b.sng" },
      { env, lossless: true, require: [{ guarantee: "register", level: "call" }] });
    assert.equal(report.verdict, "PASS", `${id}: ${JSON.stringify(report.guarantees)}`);
  }
});
