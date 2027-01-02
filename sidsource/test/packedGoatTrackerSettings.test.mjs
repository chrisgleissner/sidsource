// What a packed tune is played with: clock, speed, hard restart, pitch and player bytes. The fixtures are generated songs
// packed by gt2reloc 2.77 (see packedGoatTracker.test.mjs); speed8.sid (-S8) and subtunes.sid (two different songs) pack
// hand-made songs, speed8-vibrato.sid multispeed.sng with -S8, wide-vibrato.sid one with a vibrato wider than a score can hold. The other cases change bytes of a fixture's header or player.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "#test/runner";
import { parse } from "yaml";
import { runCli } from "../src/cli.js";
import { parseGoatTracker } from "../src/interchange/goattracker.js";
import { decodePacked } from "../src/interchange/packed/index.js";

const fixture = (name) => fs.readFileSync(new URL(`./fixtures/packed/${name}`, import.meta.url));
const folder = () => fs.mkdtempSync(path.join(os.tmpdir(), "packed-"));

async function cli(args, cwd) {
  let out = "", err = "";
  const code = await runCli(args, { cwd, env: {}, out: (s) => { out += s; }, err: (s) => { err += s; }, outBytes: () => {} });
  return { code, out, err, all: `${out}\n${err}` };
}

/** Converts `bytes` as tune.sid with --method decode; returns the run, the JSON result and the written text. */
async function converted(bytes, output, flags = []) {
  const dir = folder();
  fs.writeFileSync(path.join(dir, "tune.sid"), bytes);
  const run = await cli(["convert", "tune.sid", output, "--json", "--method", "decode", ...flags], dir);
  assert.equal(run.code, 0, run.all);
  const { result } = JSON.parse(run.out);
  const file = path.join(dir, output);
  return { run, result, codes: result.losses.map((l) => l.code), text: fs.readFileSync(file, "utf8"), dir };
}

/** The lines of the normal text output. */
async function printed(bytes, output, flags = []) {
  const dir = folder();
  fs.writeFileSync(path.join(dir, "tune.sid"), bytes);
  return cli(["convert", "tune.sid", output, "--method", "decode", ...flags], dir);
}

function patched(name, change) {
  const bytes = Buffer.from(fixture(name));
  change(bytes);
  return bytes;
}
const setSpeed = (value) => (bytes) => bytes.writeUInt32BE(value, 0x12);
/** Header flags, bits 2 and 3: 2 is NTSC. */
const ntsc = patched("generated.sid", (bytes) => bytes.writeUInt16BE((bytes.readUInt16BE(0x76) & ~0x0c) | 0x08, 0x76));

test("an NTSC tune stays NTSC, with the register values of its table", async () => {
  const yaml = await converted(ntsc, "tune.yaml");
  assert.equal(yaml.result.method, "decode");
  assert.equal(parse(yaml.text).mode, "NTSC");
  // A-4 of GoatTracker's table.
  assert.equal(parse(yaml.text).tuning.registers.A4, 0x1d46);
  assert.ok(!yaml.codes.includes("unpack.clock"));
  const sng = await converted(ntsc, "tune.sng");
  assert.ok(sng.codes.includes("unpack.clock"), sng.codes.join());
});

test("settings that a song file does not hold are shown with GoatTracker's options; a score holds them", async () => {
  const text = await printed(fixture("generated-options.sid"), "tune.sng");
  assert.equal(text.code, 0, text.all);
  for (const option of ["-S2", "-AF800", "-B1"]) assert.ok(text.all.includes(option), `${option} in ${text.all}`);
  assert.notEqual((await printed(fixture("generated-options.sid"), "tune.sng", ["--lossless"])).code, 0);
  const yaml = await converted(fixture("generated-options.sid"), "tune.yaml");
  assert.equal(parse(yaml.text).speed, 2);
  for (const code of ["unpack.player-speed", "unpack.hard-restart"]) assert.ok(!yaml.codes.includes(code), code);
  assert.ok(yaml.codes.includes("unpack.buffered-writes") && yaml.codes.includes("unpack.alternative-player"), yaml.codes.join());
  assert.ok(yaml.codes.includes("unpack.not-stored"), "the decoder's own notes are in the losses");
});

test("another pitch of A-4: shown for a song file, stored in a score", async () => {
  const text = await printed(fixture("tuned.sid"), "tune.sng");
  assert.ok(text.all.includes("-G432"), text.all);
  const yaml = await converted(fixture("tuned.sid"), "tune.yaml");
  assert.ok(!yaml.codes.includes("unpack.pitch"), yaml.codes.join());
  // 432 Hz on the PAL clock: 432 * 2^24 / 985248.
  assert.equal(parse(yaml.text).tuning.registers.A4, 7356);
  const midi = await converted(fixture("tuned.sid"), "tune.mid");
  assert.ok(midi.codes.includes("unpack.pitch"), midi.codes.join());
});

test("a frequency table of its own: reported for a song file, stored in a score", async () => {
  // One entry of the rising table moved by one: no pitch of A-4 gives it.
  const custom = Buffer.from(fixture("tuned.sid"));
  const song = decodePacked(custom, "sid").song;
  const low = custom.indexOf(Buffer.from(song.settings.pitches.values.map((v) => v & 0xff)));
  assert.ok(low > 0);
  const index = 57 - song.settings.pitches.first;
  custom[low + index] += 1;
  const sng = await converted(custom, "tune.sng");
  assert.ok(sng.codes.includes("unpack.pitch"), sng.codes.join());
  const yaml = await converted(custom, "tune.yaml");
  assert.equal(parse(yaml.text).tuning.registers.A4, song.settings.pitches.values[index] + 1);
});

test("a changed master volume in the player is reported, not dropped", async () => {
  // mt_masterfader: `ora #$0f` in the source.
  const quiet = patched("all-features.sid", (bytes) => { const at = bytes.indexOf(Buffer.from([0x09, 0x0f, 0x8d, 0x18, 0xd4])); assert.ok(at > 0); bytes[at + 1] = 0x03; });
  const sng = await converted(quiet, "tune.sng");
  const loss = sng.result.losses.find((l) => l.code === "unpack.leftovers");
  assert.equal(loss?.severity, "approx", sng.codes.join());
  assert.match(loss.message, /\$D418/);
});

test("the PSID speed flag: the CIA timer without timer code is not one call per frame", async () => {
  const cia = patched("generated.sid", setSpeed(0xffffffff));
  const auto = decodePacked(cia, "sid");
  assert.equal(auto.ok, false);
  assert.match(auto.reason, /60 times a second/);
  assert.ok(decodePacked(cia, "sid", { unverifiedEntry: true }).song.notes.some((n) => n.code === "unpack.entry" && n.severity === "approx"));
  // Timer code that the init address skips does not run.
  const skipped = patched("multispeed.sid", (bytes) => bytes.writeUInt16BE(bytes.readUInt16BE(0x0a) + 10, 0x0a));
  assert.equal(decodePacked(skipped, "sid").ok, false);
});

test("the PSID speed flag: a tune packed for -S2 and played once per frame", () => {
  const { song } = decodePacked(patched("multispeed.sid", setSpeed(0)), "sid");
  assert.equal(song.settings.speed, 1);
  assert.ok(song.notes.some((n) => n.code === "unpack.timing" && n.severity === "approx"));
});

test("a decoded song that cannot become a score fails with --method decode and can still be traced", async () => {
  const dir = folder();
  fs.writeFileSync(path.join(dir, "tune.sid"), fixture("wide-vibrato.sid"));
  const decode = await cli(["convert", "tune.sid", "tune.yaml", "--method", "decode"], dir);
  assert.equal(decode.code, 3, decode.all);
  const auto = await cli(["convert", "tune.sid", "tune.yaml", "--seconds", "4"], dir);
  assert.equal(auto.code, 0, auto.all);
  const imported = await cli(["import", "tune.sid", "-o", "imported.yaml"], dir);
  assert.equal(imported.code, 3, imported.all);
  assert.match(imported.all, /"sidsource convert" traces it instead/);
});

test("import says when it lowers the speed", async () => {
  const dir = folder();
  fs.writeFileSync(path.join(dir, "tune.sid"), fixture("speed8.sid"));
  const run = await cli(["import", "tune.sid", "-o", "tune.yaml"], dir);
  assert.equal(run.code, 0, run.all);
  assert.match(run.all, /speed multiplier 8; it is converted as 4/);
});

test("import --help names sid and prg", async () => {
  assert.match((await cli(["import", "--help"], folder())).all, /sid or prg/);
});

test("--seconds on a decoded tune is said to have no effect", async () => {
  const run = await converted(fixture("generated.sid"), "tune.sng", ["--seconds", "2"]);
  assert.match(run.run.err + run.run.out, /--seconds has no effect on a decoded tune/);
});

test("auto traces a packed tune and says what --method decode is for", async () => {
  const dir = folder();
  fs.writeFileSync(path.join(dir, "tune.sid"), fixture("table-commands.sid"));
  const run = await cli(["convert", "tune.sid", "tune.yaml", "--json", "--seconds", "3"], dir);
  assert.equal(run.code, 0, run.all);
  assert.equal(JSON.parse(run.out).result.method, "trace");
  assert.match(run.all, /--method decode reads its song data instead.*weaker sound match/);
});

test("a packed .prg is read only with --method decode", async () => {
  const dir = folder();
  fs.writeFileSync(path.join(dir, "tune.prg"), fixture("generated.prg"));
  const auto = await cli(["convert", "tune.prg", "tune.yaml"], dir);
  assert.equal(auto.code, 3, auto.all);
  assert.match(auto.all, /--method decode reads its song data/);
  assert.equal((await cli(["convert", "tune.prg", "tune.yaml", "--method", "decode"], dir)).code, 0);
});

test("the start song of the header is the song of a score", async () => {
  const second = patched("subtunes.sid", (bytes) => bytes.writeUInt16BE(2, 0x10));
  const byHeader = await converted(second, "tune.yaml");
  assert.equal(byHeader.text, (await converted(fixture("subtunes.sid"), "tune.yaml", ["--song", "2"])).text);
  assert.notEqual(byHeader.text, (await converted(fixture("subtunes.sid"), "tune.yaml")).text);
});

// timing.sid and timing-o0r0.sid pack one song with a portamento and a pulse sweep, the second with -O0 -R0.
test("the packer options -O and -R are reported, and the rests that a score does not have", async () => {
  const packed = decodePacked(fixture("timing.sid"), "sid").song, every = decodePacked(fixture("timing-o0r0.sid"), "sid").song;
  assert.deepEqual([packed.settings.pulseOptimization, packed.settings.realtimeOptimization], [true, true]);
  assert.deepEqual([every.settings.pulseOptimization, every.settings.realtimeOptimization], [false, false]);
  assert.match(every.notes.find((n) => n.code === "unpack.player-settings").message, /-O0 -R0/);
  const sng = await converted(fixture("timing-o0r0.sid"), "tune.sng");
  const loss = sng.result.losses.find((l) => l.code === "unpack.player-optimization");
  assert.equal(loss?.severity, "approx", sng.codes.join());
  assert.match(loss.message, /-O0 -R0/);
  // The same song data gives the same score; the report names the rests that the score does not have.
  assert.deepEqual(Buffer.from(packed.bytes), Buffer.from(every.bytes));
  const resting = await converted(fixture("timing.sid"), "tune.yaml"), running = await converted(fixture("timing-o0r0.sid"), "tune.yaml");
  assert.deepEqual(parse(resting.text).instruments, parse(running.text).instruments);
  assert.deepEqual(parse(resting.text).voices, parse(running.text).voices);
  const rests = (score) => score.result.losses.find((l) => l.code === "unpack.player-optimization");
  assert.equal(rests(resting)?.severity, "approx");
  assert.match(rests(resting).message, /pulse sweeps \(-O1\), slides and vibrato \(-R1\)/);
  assert.equal(rests(running), undefined);
});

// gt2reloc packs the pulse width in one byte when no set value and no speed of the song's pulse table uses its low digit.
// The player then writes this byte to both width registers. A song without a pulse table has no such code.
test("the one-byte pulse width of the packed player is read, as the pulse table of the song demands it", () => {
  for (const [name, expected] of [["timing", true], ["all-features", false]]) {
    const song = parseGoatTracker(fixture(`${name}.sng`)), left = song.ltable[1], right = song.rtable[1];
    assert.ok(left.some((value) => value !== 0), `${name} has a pulse table`);
    assert.equal(left.every((value, i) => value === 0xff || (right[i] & 0x0f) === 0), expected, `${name}: low digits in the table`);
    assert.equal(decodePacked(fixture(`${name}.sid`), "sid").song.settings.simplePulse, expected, name);
  }
});

test("decoding a crafted file stops at its limit of emulated cycles", { timeout: 120_000 }, () => {
  const packed = fixture("generated.sid");
  const data = packed.readUInt16BE(6);
  const load = packed.readUInt16LE(data);
  const at = load + packed.length - data - 2;
  // An init routine that waits about 1.3 million cycles, and a header with 32 songs.
  const wait = [0xa2, 0x00, 0xa0, 0x00, 0x88, 0xd0, 0xfd, 0xca, 0xd0, 0xfa];
  const slow = Buffer.concat([packed, Buffer.from([...wait, ...wait, ...wait, ...wait, 0x4c, load & 0xff, load >> 8])]);
  slow.writeUInt16BE(at, 0x0a);
  slow.writeUInt16BE(32, 0x0e);
  const result = decodePacked(slow, "sid");
  assert.equal(result.ok, false);
  // An amount of work, so the same file gives the same answer on every machine.
  assert.match(result.reason, /more than 100000000 emulated CPU cycles/);
});
