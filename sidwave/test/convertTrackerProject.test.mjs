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
import { parseGoatTracker } from "../src/interchange/goattracker.ts";
import { readGoatTrackerProject as read, writeGoatTrackerProject as write } from "../src/interchange/project/goattracker.ts";
import { projectProblems } from "../src/interchange/project/model.ts";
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
const SEEDS = 40;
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
const STEREO = (played = 6) => {
  const mono = sng({
    title: "Two SIDs", author: "Tester", copyright: "", subtunes: [[[0], [1], [2], [1], [0], [2]]],
    instruments: [instrument("lead"), instrument("bass")], wave: [[0x11, 0], [0xff, 0]], pulse: [], filter: [], speed: [],
    patterns: [pattern([[0, C4, 1]]), pattern([[0, C4 - 24, 2]]), pattern([])],
  });
  const settings = Array.from({ length: 18 }, () => 0);
  settings[0] = 0x1f;
  settings[14] = played;
  return Uint8Array.from([...mono, ...settings]);
};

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
  assert.deepEqual(project.instruments.map((i) => [i.name.text, i.restart, i.start]).at(-1), ["unused", { calls: 2, gateOff: false, envelope: "player", control: null }, { control: null, gate: false }]);
  assert.deepEqual(project.patterns[0].rows.map((r) => r.commands[0]), [
    { kind: "tempo", scope: "all", cycle: [9, 6], ref: 3 },
    { kind: "slide", direction: "up", rate: { unit: "register", value: 0x30 }, ref: 1 },
    { kind: "portamento", rate: { unit: "semitone", shift: 2 }, ref: 2 },
    { kind: "tempo", scope: "voice", cycle: [6] },
  ]);
  assert.deepEqual(project.instruments[0].vibrato, { shape: { depth: { unit: "register", value: 0x20 }, calls: 4 }, ref: 0, delay: 4 });
  assert.deepEqual(project.tables[0].entries.slice(3, 6), [
    { kind: "wave", delay: 3, control: null, pitch: { rel: 12 } },
    { kind: "command", command: { kind: "slide", direction: "up", rate: { unit: "register", value: 0x420 }, ref: 0 } },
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
  assert.match(two.notices.join(), /--voices: converted through the SIDWave score/);
  const old = await convert(gts("GTS3"), options);
  assert.deepEqual(old.losses.map((l) => [l.code, l.severity]), [["format.upgraded", "info"]]);
  const verified = await convert(gts(), { ...options, verify: true, keepScore: true });
  assert.ok(verified.score.length > 0);
  assert.equal(verified.metrics.available, true);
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
