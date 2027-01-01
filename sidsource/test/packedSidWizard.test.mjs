// Tunes saved by SID-Maker, SID-Wizard's exporter, read back into their modules. The fixtures in test/fixtures/packed are
// the hand-made modules of helpers/swmKit.mjs (no third-party music) packed by the exporter of SID-Wizard 1.9.7:
// sidwizard.sid with the normal player, sidwizard-light-3x.sid with the light player at three calls per frame and
// sidwizard-2sid.sid for two SIDs. The player code in them is SID-Wizard's, which declares itself WTF-licensed.
// The decoded module is evidence for the reader; every output of the command line goes through the SIDSource text.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { runCli } from "../src/cli.js";
import { decodePacked } from "../src/interchange/packed/index.js";
import { releaseNotes } from "../src/interchange/packed/sidwizard.js";
import { parseSwm } from "../src/interchange/swm.js";

const fixture = (name) => fs.readFileSync(new URL(`./fixtures/packed/${name}`, import.meta.url));
const NAMES = [["sidwizard", "swm"], ["sidwizard-light-3x", "swm"], ["sidwizard-2sid", "sws"]];
const decoded = (bytes) => {
  const result = decodePacked(bytes, "sid");
  assert.ok(result.ok, result.reason);
  return result.song;
};
const refused = (bytes) => {
  const result = decodePacked(bytes, "sid");
  assert.equal(result.ok, false);
  return result.reason;
};
/** What a tune keeps of a module: everything but the instrument names and the load address. */
const held = (m) => ({
  speed: m.speed, sequences: m.sequences.map((s) => [...s]), patterns: m.patterns.map((p) => ({ length: p.length, rows: p.rows })),
  instruments: m.instruments.map((i) => [...i.data]), chords: [...m.chordTable], tempo: [...m.tempoTable], subtunes: m.subtuneTempos,
});
/** The header of a PSID is followed by the C64 data; `at` counts from the start of that data. */
const changed = (name, at, value) => {
  const bytes = Buffer.from(fixture(`${name}.sid`));
  const offset = bytes.readUInt16BE(6) + (bytes.readUInt16BE(8) ? 0 : 2);
  bytes[offset + at] = value ?? (bytes[offset + at] ^ 1);
  return bytes;
};

test("a tune saved by SID-Maker gives the module that was saved", () => {
  for (const [name, extension] of NAMES) {
    const song = decoded(fixture(`${name}.sid`));
    assert.deepEqual(held(parseSwm(song.bytes)), held(parseSwm(fixture(`${name}.${extension}`))), name);
  }
});

test("the player, the speed and the number of SIDs are reported", () => {
  const facts = NAMES.map(([name]) => decoded(fixture(`${name}.sid`)).facts);
  assert.deepEqual(facts.map((f) => [f.release, f.player, f.speed, f.sids]), [["1.9", "normal", 1, 1], ["1.9", "light", 3, 1], ["1.9", "normal", 1, 2]]);
  assert.ok(decoded(fixture("sidwizard.sid")).notes.some((n) => n.code === "unpack.instrument-names"));
});

test("a changed byte of the player or of a pointer is not decoded", () => {
  const { facts } = decoded(fixture("sidwizard.sid"));
  assert.equal(facts.address, "$1000");
  // The jump table: the fingerprint of the player no longer matches.
  assert.match(refused(changed("sidwizard", 1)), /no packed tune/);
  // The last byte of the file is the high byte of the last pattern pointer.
  const length = fixture("sidwizard.sid").length;
  const bytes = Buffer.from(fixture("sidwizard.sid"));
  bytes[length - 1] ^= 1;
  assert.match(refused(bytes), /pattern|differs|end mark/);
});

test("an address of the player that does not fit the data is not decoded", () => {
  // Offset 1022 is the second operand in the 1.9 player that holds one of the table addresses; the data is read through the first.
  assert.match(refused(changed("sidwizard", 1022)), /address at \$13FE \(player\) differs/);
  // Offset 355 of the two-SID player is an operand with the address of the second SID.
  assert.match(refused(changed("sidwizard-2sid", 355)), /SID address at \$1163 \(player\) differs/);
});

test("a tune with an older player says that it is converted as 1.9 plays it", () => {
  // The 1.7 player, assembled from its source, in front of the data of the hand-written module.
  const older = decoded(fixture("sidwizard-1.7.sid"));
  assert.equal(older.facts.release, "1.7");
  assert.ok(older.notes.some((note) => note.code === "unpack.older-player" && note.severity === "approx"));
  assert.deepEqual(held(parseSwm(older.bytes)), held(parseSwm(fixture("sidwizard.swm"))));
  assert.deepEqual(releaseNotes("1.7").map((note) => [note.severity, note.code]), [["approx", "unpack.older-player"]]);
  assert.deepEqual(releaseNotes("1.9"), []);
});

test("a speed flag in the header that does not fit the file is not decoded", () => {
  // The last byte of the PSID speed field: bit 0 is the first song.
  for (const [name, flag] of [["sidwizard", 1], ["sidwizard-light-3x", 0]]) {
    const bytes = Buffer.from(fixture(`${name}.sid`));
    bytes[0x15] = flag;
    assert.match(refused(bytes), /speed flag/);
  }
});

test("a tune that the header plays once per frame is converted at that speed", () => {
  // The three-speed fixture without its speed bit: a player calls it 50 times a second, not 150.
  const bytes = Buffer.from(fixture("sidwizard-light-3x.sid"));
  bytes[0x15] = 0;
  const attempt = decodePacked(bytes, "sid", { unverifiedEntry: true });
  assert.ok(attempt.ok, attempt.reason);
  assert.equal(parseSwm(attempt.song.bytes).speed, 1);
  assert.equal(attempt.song.settings.speed, 1);
  assert.ok(attempt.song.notes.some((note) => note.code === "unpack.timing" && note.severity === "approx"));
  // The other player types are reported too.
  assert.ok(attempt.song.notes.some((note) => note.code === "unpack.player-type"));
});

test("bytes behind the song data are not ignored", () => {
  assert.match(refused(Buffer.concat([fixture("sidwizard.sid"), Buffer.from([0])])), /the file ends at/);
});

test("a tune saved after it played decodes and says so", () => {
  // Offset $70 is in the variables of the player, behind the tune header; the player sets them when it starts.
  const song = decoded(changed("sidwizard", 0x70, 0x55));
  assert.ok(song.notes.some((n) => n.code === "unpack.player-variables"));
  assert.deepEqual(held(parseSwm(song.bytes)), held(parseSwm(fixture("sidwizard.swm"))));
});

test("truncated and damaged tunes end with a reason, never a crash", () => {
  let state = 1;
  const next = (limit) => (state = (state * 48271) % 2147483647) % limit;
  for (const [name] of NAMES) {
    const original = fixture(`${name}.sid`);
    for (let length = 130; length < original.length; length += 397) assert.equal(typeof refused(original.subarray(0, length)), "string");
    for (let run = 0; run < 40; run++) {
      const bytes = Buffer.from(original);
      // Behind the player most bytes are song data and pointers.
      for (let i = 0; i < 1 + next(3); i++) bytes[original.length - 1 - next(300)] = next(256);
      const result = decodePacked(bytes, "sid");
      assert.ok(result.ok || typeof result.reason === "string");
    }
  }
});

async function cli(args, cwd) {
  let out = "", err = "";
  const code = await runCli(args, { cwd, out: (t) => { out += t; }, err: (t) => { err += t; } });
  return { code, out, err };
}

test("convert writes a module from the SIDSource text, not the module it decoded", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "swpacked-"));
  try {
    fs.writeFileSync(path.join(dir, "tune.sid"), fixture("sidwizard.sid"));
    const run = await cli(["convert", "tune.sid", "out.swm", "--method", "decode", "--keep-score", "score.sid.yaml", "--json"], dir);
    assert.equal(run.code, 0, run.err);
    const written = fs.readFileSync(path.join(dir, "out.swm"));
    assert.notDeepEqual([...written], [...decoded(fixture("sidwizard.sid")).bytes]);
    // The score alone gives the same file.
    const again = await cli(["convert", "score.sid.yaml", "again.swm"], dir);
    assert.equal(again.code, 0, again.err);
    assert.deepEqual(held(parseSwm(fs.readFileSync(path.join(dir, "again.swm")))), held(parseSwm(written)));
    assert.match(run.out, /"method": ?"decode"/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("import reads a tune saved by SID-Maker", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "swpacked-"));
  try {
    fs.writeFileSync(path.join(dir, "tune.sid"), fixture("sidwizard.sid"));
    const run = await cli(["import", "tune.sid", "-o", "score.sid.yaml"], dir);
    assert.equal(run.code, 0, run.err);
    assert.match(fs.readFileSync(path.join(dir, "score.sid.yaml"), "utf8"), /sidsource:/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
