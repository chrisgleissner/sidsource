// CheeseCutter to CheeseCutter through the tracker project model (doc/design/tracker-project.md). Hand-built songs need no
// player. The corpus and generated seeds, built with CheeseCutter's player from the local sources, are compared by the
// project reader of the verifier and by the player.
import test from "#test/runner";
import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";
import { convert } from "../src/interchange/convert.ts";
import { parseCheeseCutter, songOrderLists } from "../src/interchange/cheesecutter.ts";
import { readCheeseCutterProject as read, writeCheeseCutterProject as write } from "../src/interchange/project/cheesecutter.ts";
import { projectProblems } from "../src/interchange/project/model.ts";
import { compareProject } from "../src/verify/native/project/compare.ts";
import { verifyConversion } from "../src/verify/native/verifyConversion.ts";
import { corpus } from "./corpus/build.mjs";
import { generate } from "./corpus/generator.mjs";
import { ctFile, smallSong, speedListSong, structureSong } from "./helpers/ctFixtures.mjs";
import { buildCtPlayer } from "./helpers/ctPlayerBuild.mjs";
import { skipUnless } from "./helpers/differentialTools.mjs";

const player = buildCtPlayer();
const noCt = skipUnless("SIDSOURCE_CHEESECUTTER_DIR", Boolean(player), "the CheeseCutter sources or a C compiler are not available");
const SEEDS = Number(process.env.SIDSOURCE_PROJECT_SEEDS ?? 40);
const options = { inputName: "in.ct", to: "cheesecutter" };
const songs = () => [["small", ctFile(smallSong())], ["structure", ctFile(structureSong())], ["speed list", ctFile(speedListSong())], ["funk speed 1 twice", ctFile(speedListSong({ speed: 0 }))]];
const same = (a, b) => compareProject({ format: "cheesecutter", bytes: a }, { format: "cheesecutter", bytes: b });
/** The project without the source bytes of its elements. */
const bare = (project) => {
  const copy = structuredClone(project);
  for (const element of [...copy.patterns, ...copy.instruments, ...copy.tables, ...copy.subtunes.flatMap((s) => s.channels)]) delete element.origin;
  return copy;
};

test("a song is converted through the project and keeps every element, without a driver", async () => {
  for (const [id, bytes] of songs()) {
    assert.deepEqual(projectProblems(read(bytes)), [], id);
    const result = await convert(bytes, options);
    assert.deepEqual(result.chain, ["read:cheesecutter", "project", "write:cheesecutter"], id);
    assert.deepEqual(result.losses, [], id);
    const checked = same(bytes, result.output);
    assert.equal(checked.status, "PASS", `${id}: ${JSON.stringify(checked.differences)}`);
    assert.deepEqual(read(result.output).subtunes, read(bytes).subtunes, id);
    // Without the source bytes the model says the same.
    const rewritten = write(bare(read(bytes)));
    assert.deepEqual(rewritten.classifications.filter((c) => c.classification !== "EXACT" && c.classification !== "EQUIVALENT"), [], id);
    const strip = (p) => JSON.parse(JSON.stringify(p, (key, value) => (key === "origin" ? undefined : value)));
    assert.deepEqual(strip(read(rewritten.bytes)), strip(read(bytes)), id);
  }
});

// The command names chord 1 and the index table of the fixture holds 0 for it: the player reads that table, as the trace in
// convertTranslateCt.test.mjs shows.
test("the model holds the values of the player", () => {
  const project = read(ctFile(structureSong()));
  assert.deepEqual(project.patterns.find((p) => p.id === 1).rows.slice(0, 4).map((r) => [r.note, r.instrument, r.commands]), [
    [{ kind: "on", pitch: 36, restart: true }, 0, [{ kind: "chord", ref: { table: 3, position: 0 } }]],
    [{ kind: "rest" }, undefined, []], [{ kind: "rest" }, undefined, []], [{ kind: "on", pitch: 40, restart: false }, undefined, []],
  ]);
  assert.deepEqual(project.patterns.find((p) => p.id === 1).rows[8].commands, [{
    kind: "vibrato", shape: { depth: { unit: "semitone", shift: 3 }, callsPerDirection: 1, firstCalls: 0.5, firstDirection: "up", growth: 4 }, lasts: "note", entry: { table: 4, position: 1 },
  }]);
  assert.deepEqual(project.patterns.find((p) => p.id === 2).rows[12].commands, [{ kind: "tempo", scope: "all", cycle: [4] }]);
  const [first] = project.instruments;
  assert.deepEqual([first.gateLead, first.start, first.restart, first.envelope], [2, { control: 0x41, gate: true }, { gateOff: true, control: null, envelope: [0, 0, 0, 0] }, [0, 8, 10, 5]]);
  assert.deepEqual(project.tables[1].entries[1], { kind: "pulse", set: 0x880, add: 8, calls: 33, next: null });
  assert.deepEqual(read(ctFile(speedListSong())).subtunes[0].tempo, { cycle: [4, 3, 3, 3] });
  assert.deepEqual(project.subtunes[0].channels[0].order, [{ pattern: 1, transpose: 0, repeat: 1 }, { pattern: 2, transpose: 5, repeat: 1 }, { pattern: 1, transpose: 0, repeat: 1 }, { pattern: 2, transpose: -3, repeat: 1 }]);
  assert.deepEqual(project.subtunes[0].channels[0].loop, { entry: 1, from: "entry" });
});

test("table rows of the wave and filter programs have the moments of the player", () => {
  const project = read(ctFile(smallSong({
    wave: [[0x00, 0x41], [0x00, 0x04], [0x8c, 0xf0], [0x7f, 0x01]],
    filter: [[0x90, 0xf1, 0x40, 0x00], [0x04, 0xfc, 0xff, 0x7f]],
  })));
  assert.deepEqual(project.tables[0].entries.slice(1, 5), [
    { kind: "wave", wait: 0, hold: 4, control: 0x41, pitch: { rel: 0 } },
    { kind: "wave", wait: 0, control: null, pitch: { rel: 0 } },
    { kind: "wave", wait: 0, control: 0, pitch: { abs: 12 } },
    { kind: "jump", jump: 1 },
  ]);
  assert.deepEqual(project.tables[2].entries.slice(1, 3), [
    { kind: "filter", mode: 0x10, resonance: 15, route: 1, set: 0x400, calls: 1, delay: 1 },
    { kind: "filter", add: -16, calls: 5, delay: 1, next: null },
  ]);
});

test("an edited note and a renamed instrument are written", () => {
  const bytes = ctFile(structureSong());
  const project = read(bytes);
  project.patterns.find((p) => p.id === 1).rows[4].note = { kind: "on", pitch: 55, restart: true };
  project.instruments[1].name = { ...project.instruments[1].name, text: "renamed" };
  const { bytes: out, classifications } = write(project);
  assert.deepEqual(classifications.filter((c) => c.classification !== "EXACT"), []);
  const after = read(out);
  assert.deepEqual(after.patterns.find((p) => p.id === 1).rows[4].note, { kind: "on", pitch: 55, restart: true });
  assert.equal(after.instruments[1].name.text, "renamed");
  assert.equal(parseCheeseCutter(out).instrumentNames[1], "renamed");
  assert.equal(same(bytes, out).differenceCount, 2);
});

test("a command that CheeseCutter does not have is left out and reported; new commands take free table rows", () => {
  const project = read(ctFile(structureSong()));
  const rows = project.patterns.find((p) => p.id === 3).rows;
  rows[0].commands = [{ kind: "waveform", value: 0x21 }];
  rows[1].commands = [{ kind: "detune", value: -5 }];
  rows[2].commands = [{ kind: "volume", value: 3 }, { kind: "volume", value: 4 }];
  const { bytes: out, classifications } = write(project);
  assert.deepEqual(classifications.filter((c) => c.classification !== "EXACT").map((c) => [c.element, c.classification]), [["pattern 3 row 0", "UNSUPPORTED"], ["pattern 3 row 2", "UNSUPPORTED"]]);
  assert.match(classifications.find((c) => c.classification === "UNSUPPORTED").effect, /the waveform does not change/);
  const after = read(out).patterns.find((p) => p.id === 3).rows;
  assert.deepEqual(after.slice(0, 3).map((r) => r.commands), [[], [{ kind: "detune", value: -5, entry: { table: 4, position: 2 } }], [{ kind: "volume", value: 3 }]]);
});

test("--title is written; a driver of another chip count is refused", async () => {
  const bytes = ctFile(smallSong());
  const result = await convert(bytes, { ...options, title: "Other" });
  assert.equal(parseCheeseCutter(result.output).title, "Other");
  assert.throws(() => write(read(bytes), { driver: ctFile(smallSong({ version: 129 })) }), /player for 2 SIDs; the song uses 1/);
});

test("a stereo song keeps its six order lists", () => {
  const six = Array.from({ length: 6 }, (_, v) => inflateOrder(v));
  const bytes = ctFile(smallSong({ version: 129, subtunes: [six.slice(0, 3), six.slice(3)] }));
  const project = read(bytes);
  assert.deepEqual([project.sids, project.subtunes.length, project.subtunes[0].channels.length], [2, 1, 6]);
  const written = parseCheeseCutter(write(bare(project)).bytes);
  assert.deepEqual(songOrderLists(written, 0).lists, songOrderLists(parseCheeseCutter(bytes), 0).lists);
});
function inflateOrder(voice) {
  const list = inflateSync(ctFile(smallSong()).subarray(3)).subarray(65536 + 261 + 160 + 2048, 65536 + 261 + 160 + 2048 + 1024).slice();
  list[0] = 0xa0 + voice;
  return list;
}

const corpusSongs = () => [
  ...corpus(["cheesecutter"]).map((c) => [c.id, c.bytes]),
  ...Array.from({ length: SEEDS }, (_, i) => [`seed ${i + 1}`, generate(i + 1, ["cheesecutter"]).bytes]),
];

test("the corpus and generated seeds keep every element", { skip: noCt }, async () => {
  for (const [id, bytes] of corpusSongs()) {
    const result = await convert(bytes, options);
    assert.deepEqual(result.losses, [], id);
    const checked = same(bytes, result.output);
    assert.equal(checked.status, "PASS", `${id}: ${JSON.stringify(checked.differences)}`);
  }
});

// The player runs a song to the end of its second pass, which takes seconds to minutes: a sample of the songs.
test("converted songs pass lossless in the player, and play the same without the source bytes", { skip: noCt }, async () => {
  const all = corpusSongs();
  const env = { PATH: process.env.PATH };
  const require = [{ guarantee: "register", level: "call" }];
  for (const [id, given] of [...all.filter((_, i) => i % 24 === 0).slice(0, 6), ...["seed 1", "seed 2"].map((id) => all.find((s) => s[0] === id))]) {
    const source = { bytes: Buffer.from(given), format: "cheesecutter", name: "a.ct" };
    const result = await convert(given, options);
    const report = await verifyConversion(source, { bytes: Buffer.from(result.output), format: "cheesecutter", name: "b.ct" }, { env, lossless: true, losses: result.losses, require });
    assert.equal(report.verdict, "PASS", `${id}: ${JSON.stringify(report.guarantees)}`);
    const played = await verifyConversion(source, { bytes: Buffer.from(write(bare(read(given))).bytes), format: "cheesecutter", name: "c.ct" }, { env, require: [{ guarantee: "musical" }, ...require] });
    assert.equal(played.verdict, "PASS", `${id} without origin: ${JSON.stringify(played.guarantees)}`);
  }
});
