// SID Factory II to SID Factory II through the tracker project model (doc/design/tracker-project.md). Hand-built songs need no
// driver. The corpus, generated seeds and the timing of each driver version use the drivers of SIDSOURCE_SF2_DIR.
import test from "#test/runner";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { Cpu6502 } from "6502-toolkit/cpu6502";
import { convert } from "../src/interchange/convert.ts";
import { parseSf2 } from "../src/interchange/sf2.ts";
import { readSf2Project as read, writeSf2Project as write } from "../src/interchange/project/sf2.ts";
import { projectProblems } from "../src/interchange/project/model.ts";
import { compareProject } from "../src/verify/native/project/compare.ts";
import { verifyConversion } from "../src/verify/native/verifyConversion.ts";
import { corpus } from "./corpus/build.mjs";
import { generate } from "./corpus/generator.mjs";
import { smallSf2, structureSf2, tempoSf2, sf2File, seqBytes } from "./helpers/sf2Fixtures.mjs";
import { driverFile } from "./helpers/sf2DriverFixtures.mjs";
import { skipUnless, toolPath } from "./helpers/differentialTools.mjs";

const DRIVERS = path.join(toolPath("SIDSOURCE_SF2_DIR"), "SIDFactoryII/drivers");
const noDriver = skipUnless("SIDSOURCE_SF2_DIR", fs.existsSync(path.join(DRIVERS, "sf2driver11_00.prg")), "the SID Factory II drivers are not available");
const driverBytes = (name) => fs.readFileSync(path.join(DRIVERS, `sf2driver${name}.prg`));
const VERSIONS = ["11_00", "11_01", "11_02", "11_03", "11_04", "11_04_01", "11_05"];
const SEEDS = Number(process.env.SIDSOURCE_PROJECT_SEEDS ?? 40);
const options = { inputName: "in.sf2", to: "sf2" };
const same = (a, b) => compareProject({ format: "sf2", bytes: a }, { format: "sf2", bytes: b });
const lost = (classifications) => classifications.filter((c) => c.classification !== "EXACT" && c.classification !== "EQUIVALENT");
/** The project without the source bytes of its elements. */
const bare = (project) => {
  const copy = structuredClone(project);
  for (const element of [...copy.patterns, ...copy.instruments, ...copy.tables, ...copy.subtunes.flatMap((s) => s.channels)]) delete element.origin;
  return copy;
};
const hand = () => [["small", smallSf2()], ["structure", structureSf2()], ["tempo", tempoSf2()], ["11.05", smallSf2({ minor: 5 })]];

test("a song is converted through the project, byte for byte, without a driver", async () => {
  for (const [id, bytes] of hand()) {
    assert.deepEqual(projectProblems(read(bytes)), [], id);
    const result = await convert(bytes, options);
    assert.deepEqual(result.chain, ["read:sf2", "project", "write:sf2"], id);
    assert.deepEqual(result.losses, [], id);
    assert.deepEqual(Buffer.from(result.output), bytes, id);
    const checked = same(bytes, result.output);
    assert.equal(checked.status, "PASS", `${id}: ${JSON.stringify(checked.differences)}`);
    const rewritten = write(bare(read(bytes)));
    assert.deepEqual(lost(rewritten.classifications), [], id);
    assert.deepEqual(read(rewritten.bytes).instruments.map((i) => i.tables), read(bytes).instruments.map((i) => i.tables), id);
  }
});

test("the model holds the values of the driver", () => {
  const project = read(structureSf2());
  assert.deepEqual(project.patterns.find((p) => p.id === 1).rows[8], {
    note: { kind: "on", pitch: 0x30, restart: true }, instrument: 1,
    commands: [{ kind: "chord", ref: { table: 3, position: 2 }, calls: 1, entry: { table: 5, position: 0 } }],
  });
  assert.deepEqual(project.tables[0].entries[3], { kind: "wave", wait: 0, control: 0x41, pitch: { rel: 12 } });
  assert.deepEqual(project.tables[1].entries.slice(1, 4), [{ kind: "pulse", set: 0x800, calls: 2 }, { kind: "pulse", add: 32, calls: 3 }, { kind: "jump", jump: 2 }]);
  assert.deepEqual(project.tables[2].entries[1], { kind: "filter", mode: 0x10, resonance: 0, route: 0, set: 0x040, calls: 1 });
  assert.deepEqual(project.tables[3].entries[5], { kind: "jump", jump: 0, fromStart: true });
  assert.deepEqual(project.subtunes[0].tempo, { cycle: [5, 4] });
  assert.deepEqual(project.subtunes[0].channels[0].loop, { entry: 1, from: "entry" });
  assert.deepEqual(project.subtunes[0].channels[0].order.map((e) => [e.pattern, e.transpose]), [[1, 0], [2, 5], [1, 0], [2, -3]]);
  const [first] = project.instruments;
  assert.deepEqual([first.gateLead, first.start, first.envelope], [2, { control: 1, gate: true }, [0, 8, 10, 5]]);
  assert.deepEqual(first.restart, { gateOff: true, control: null, envelope: [0, 15, 0, 0] });
});

test("an edited note and a renamed instrument are written", () => {
  const bytes = structureSf2();
  const project = read(bytes);
  project.patterns.find((p) => p.id === 1).rows[2].note = { kind: "on", pitch: 55, restart: false };
  project.instruments[1].name = { text: "renamed" };
  const { bytes: out, classifications } = write(project);
  assert.deepEqual(lost(classifications), []);
  const after = read(out);
  assert.deepEqual(after.patterns.find((p) => p.id === 1).rows[2].note, { kind: "on", pitch: 55, restart: false });
  assert.equal(after.instruments[1].name.text, "renamed");
  assert.equal(same(bytes, out).status, "FAIL");
});

test("a command that the driver does not have is left out and reported; new commands take free table rows", () => {
  const project = read(smallSf2());
  const rows = project.patterns.find((p) => p.id === 1).rows;
  rows[0].commands = [{ kind: "waveform", value: 0x21 }];
  rows[2].commands = [{ kind: "volume", value: 3 }];
  rows[4].commands = [{ kind: "envelope", attack: 1, decay: 2, sustain: 3, release: 4, lasts: "changed" }, { kind: "delay", calls: 2 }];
  const { bytes: out, classifications } = write(project);
  assert.deepEqual(lost(classifications).map((c) => c.element).sort(), ["pattern 1 row 0", "pattern 1 row 2", "pattern 1 row 4"]);
  assert.match(lost(classifications).map((c) => c.effect).join(" "), /the waveform does not change/);
  const after = read(out).patterns.find((p) => p.id === 1).rows;
  assert.deepEqual(after[4].commands.map((c) => [c.kind, c.lasts]), [["envelope", "changed"]]);
  const newer = read(smallSf2({ minor: 5 }));
  newer.patterns.find((p) => p.id === 1).rows[4].commands = rows[4].commands;
  const written = write(newer);
  assert.deepEqual(lost(written.classifications), []);
  assert.deepEqual(read(written.bytes).patterns.find((p) => p.id === 1).rows[4].commands.map((c) => c.kind), ["envelope", "delay"]);
});

test("the drivers 12 to 16 are not read; the conversion takes the score path", async () => {
  const bytes = driverFile(12);
  assert.equal(read(bytes), undefined);
  await assert.rejects(convert(bytes, options), /needs a driver/);
});

// --- the drivers -------------------------------------------------------------------------------------------------------

/** The registers of the first SID after each update call of the driver in `bytes`, for song `song`. */
function registers(bytes, calls, song = 0) {
  const { image, common } = parseSf2(bytes);
  const cpu = new Cpu6502(Uint8Array.from(image));
  const call = (address, a) => {
    cpu.mem[0x01ff] = 0xff; cpu.mem[0x01fe] = 0xfe; cpu.sp = 0xfd; cpu.pc = address; cpu.a = a;
    for (let i = 0; i < 100_000 && cpu.pc !== 0xffff; i++) cpu.step();
  };
  call(common.init, song);
  return Array.from({ length: calls }, () => { call(common.update, 0); return Uint8Array.from(cpu.mem.subarray(0xd400, 0xd419)); });
}

/** A song with one held note whose instrument runs a pulse and a filter sweep of counter 4, and a delayed note. */
function sweeps(driver) {
  const lead = seqBytes([[0, 0x30], ...Array.from({ length: 7 }, () => [null, 0x7e])]);
  const quiet = seqBytes([[null, 0]]);
  const project = read(sf2File({
    tracks: [[[0, 1]], [[0, 0]], [[0, 0]]], sequences: { 0: quiet, 1: lead },
    instruments: { 0: [0x00, 0xf0, 0x41, 1, 1, 0] }, wave: { 0: [0x41, 0], 1: [0x7f, 0] },
    pulse: { 1: [0x88, 0x00, 0x00], 2: [0x00, 0x10, 0x04], 3: [0x00, 0x00, 0x7f], 4: [0x7f, 0, 3] },
    filter: { 1: [0x9f, 0x00, 0xf1], 2: [0x00, 0x10, 0x04], 3: [0x00, 0x00, 0x7f], 4: [0x7f, 0, 3] },
    tempo: [15, 0x7f],
  }));
  return write(project, { driver: driverBytes(driver) });
}

test("the calls of a pulse and a filter step are those of the driver version", { skip: noDriver }, () => {
  for (const version of VERSIONS) {
    const { bytes, classifications } = sweeps(version);
    assert.deepEqual(lost(classifications).filter((c) => !["driver", "auxiliary-data of song"].includes(c.element)), [], version);
    const trace = registers(bytes, 40);
    const changes = (value) => trace.map(value).filter((v, i, all) => i > 0 && v > all[i - 1]).length;
    const table = (id) => read(bytes).tables[id].entries;
    // The set step raises the value from 0 once.
    assert.equal(changes((r) => r[2] | (r[3] << 8)) - 1, table(1)[2].calls, `${version} pulse`);
    assert.equal(changes((r) => r[0x16]) - 1, table(2)[2].calls, `${version} filter`);
    // The calls stay; the counter byte that gives them depends on the version.
    assert.deepEqual([table(1)[2].calls, table(2)[2].calls], [4, 5], version);
    assert.equal(read(bytes).tables[1].origin.bytes[2 * 3 + 2], ["11_00", "11_01", "11_02"].includes(version) ? 4 : 3, version);
  }
});

test("the order lists of every song are written", { skip: noDriver }, () => {
  const project = read(write(read(structureSf2()), { driver: driverBytes("11_05") }).bytes);
  const [first] = project.subtunes;
  project.subtunes = [first, { tempo: { cycle: [3] }, channels: structuredClone(first.channels).reverse() }];
  for (const channel of project.subtunes[1].channels) delete channel.origin;
  const { bytes, classifications } = write(project);
  assert.deepEqual(lost(classifications), []);
  const after = read(bytes);
  assert.deepEqual(after.subtunes.map((s) => s.tempo.cycle), [[5, 4], [3]]);
  assert.deepEqual(after.subtunes[1].channels.map((c) => c.order.length), [2, 3, 4]);
  assert.deepEqual(Buffer.from(write(after).bytes), Buffer.from(bytes));
  assert.notDeepEqual(registers(bytes, 30, 1), registers(bytes, 30, 0));
});

const corpusSongs = () => [
  ...corpus(["sf2"]).map((c) => [c.id, c.bytes]),
  ...Array.from({ length: SEEDS }, (_, i) => [`seed ${i + 1}`, generate(i + 1, ["sf2"]).bytes]),
];

test("the corpus and generated seeds pass lossless, and play the same without the source bytes", { skip: noDriver }, async () => {
  const env = { PATH: process.env.PATH };
  const require = [{ guarantee: "register", level: "call" }];
  for (const [id, given] of corpusSongs()) {
    const source = { bytes: Buffer.from(given), format: "sf2", name: "a.sf2" };
    const result = await convert(given, options);
    assert.deepEqual(result.losses, [], id);
    const report = await verifyConversion(source, { bytes: Buffer.from(result.output), format: "sf2", name: "b.sf2" }, { env, lossless: true, losses: result.losses, require });
    assert.equal(report.verdict, "PASS", `${id}: ${JSON.stringify(report.guarantees)}`);
    const played = await verifyConversion(source, { bytes: Buffer.from(write(bare(read(given))).bytes), format: "sf2", name: "c.sf2" }, { env, require: [{ guarantee: "musical" }, ...require] });
    assert.equal(played.verdict, "PASS", `${id} without origin: ${JSON.stringify(played.guarantees)}`);
  }
});
