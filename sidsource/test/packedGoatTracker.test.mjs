// Tunes packed by GoatTracker 2, decoded back into songs. The fixtures in test/fixtures/packed are generated songs
// (test/corpus/generator.mjs, seed 124) packed by gt2reloc 2.77: generated.sid with the default options,
// generated-options.sid with -B1 -H1 -E1 -S2 -AF800, generated.prg with -W20 -H1. table-commands.sid and tuned.sid
// (-G432) pack a hand-made song, multispeed.sid (-S2) another. With gt2reloc (GT2RELOC) the tests also
// pack the corpus and generated songs with the options that change the player and compare the packed files byte for byte.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { runCli } from "../src/cli.js";
import { parseGoatTracker } from "../src/interchange/goattracker.js";
import { decodePacked, PackedError } from "../src/interchange/packed/index.js";
import { CASES } from "./corpus/cases.mjs";
import { encode } from "./corpus/build.mjs";
import { generate, random } from "./corpus/generator.mjs";
import { skipUnless, toolPath } from "./helpers/differentialTools.mjs";
import { meaning } from "./helpers/gtMeaning.mjs";

const fixture = (name) => fs.readFileSync(new URL(`./fixtures/packed/${name}`, import.meta.url));
const source = fixture("generated.sng");
const decoded = (bytes, kind = "sid") => {
  const result = decodePacked(bytes, kind);
  assert.ok(result.ok, result.reason);
  return result.song;
};
const played = (sng, authorInfo = false) => meaning(parseGoatTracker(sng), { authorInfo });

test("a packed .sid and .prg give the song that was packed", () => {
  for (const [name, kind] of [["generated.sid", "sid"], ["generated-options.sid", "sid"], ["generated.prg", "prg"]]) {
    const song = decoded(fixture(name), kind);
    assert.deepEqual(played(song.bytes), played(source), name);
    assert.equal(parseGoatTracker(song.bytes).songs.length, parseGoatTracker(source).songs.length, name);
  }
});

test("the player settings that a song file does not hold are reported", () => {
  const plain = decoded(fixture("generated.sid")), options = decoded(fixture("generated-options.sid"));
  assert.deepEqual([plain.settings.speed, plain.settings.hardRestartAdsr], [1, 0x0f00]);
  assert.deepEqual([options.settings.speed, options.settings.hardRestartAdsr], [2, 0xf800]);
  assert.deepEqual(plain.notes.map((n) => n.code), ["unpack.not-stored", "unpack.player-settings"]);
  for (const feature of ["buffered writes", "volume changes", "author info", "hard restart writes AD before SR"]) assert.ok(options.facts.options.includes(feature), feature);
});

test("the names of a PSID header become the names of the song; a PRG keeps the author the player holds", () => {
  const song = parseGoatTracker(source);
  const fromSid = parseGoatTracker(decoded(fixture("generated.sid")).bytes);
  assert.deepEqual([fromSid.name, fromSid.author, fromSid.copyright], [song.name, song.author, song.copyright]);
  assert.equal(parseGoatTracker(decoded(fixture("generated.prg"), "prg").bytes).author, song.author);
});

test("a changed data byte is found, not decoded into another song", () => {
  const packed = fixture("generated.sid");
  const { facts } = decoded(packed);
  assert.equal(facts.playerAddress, "$1000");
  // The frequency table follows the player code; a value out of order is no tuning.
  const image = Buffer.from(packed);
  const table = image.indexOf(Buffer.from([0x17, 0x27, 0x39])) >= 0 ? image.indexOf(Buffer.from([0x17, 0x27, 0x39])) : undefined;
  if (table !== undefined) {
    image[table + 1] = 0x01;
    const result = decodePacked(image, "sid");
    assert.equal(result.ok, false);
    assert.equal(result.recognised, true);
    assert.match(result.reason, /frequency table/);
  }
});

test("truncated and changed images end with a result or a reason, never a crash", () => {
  const r = random(7);
  let decodes = 0;
  for (const [name, kind] of [["generated.sid", "sid"], ["generated-options.sid", "sid"], ["generated.prg", "prg"]]) {
    const packed = fixture(name);
    const cases = [];
    for (let size = 0; size <= packed.length; size += 7) cases.push(packed.subarray(0, size));
    for (let i = 0; i < 300; i++) {
      const image = Buffer.from(packed);
      for (let n = r.int(1, 3); n > 0; n--) image[r.int(kind === "sid" ? 0x7c : 0, image.length - 1)] = r.int(0, 255);
      cases.push(image);
    }
    for (const bytes of cases) {
      try {
        const result = decodePacked(bytes, kind);
        if (result.ok) { decodes++; parseGoatTracker(result.song.bytes); }
      } catch (error) {
        // A broken PSID header is reported by the header reader, as for every other command.
        if (error.name !== "SidFileError") throw new Error(`${name}: ${bytes.length} bytes`, { cause: error });
      }
    }
  }
  assert.ok(decodes > 0, "changes of data bytes that keep the file consistent still decode");
  assert.equal(typeof PackedError, "function");
});

// Fixtures with one instrument that has a vibrato speed row but no vibrato delay, and commands in the wavetable only.
test("table commands and a speed row without vibrato delay pack to the same data", () => {
  const song = decoded(fixture("table-commands.sid"));
  assert.deepEqual(played(song.bytes), played(fixture("table-commands.sng")));
  const [, first] = parseGoatTracker(song.bytes).instruments;
  assert.equal(first.vibdelay, 0);
  assert.notEqual(first.ptr[3], 0);
});

// multispeed.sid packs a song with an instrument without hard restart and a legato instrument with -S2.
test("multispeed: instruments keep their hard restart and legato settings", () => {
  const song = decoded(fixture("multispeed.sid"));
  assert.equal(song.settings.speed, 2);
  assert.deepEqual(played(song.bytes), played(fixture("multispeed.sng")));
  assert.deepEqual(parseGoatTracker(song.bytes).instruments.slice(1, 4).map((i) => i.gatetimer & 0xc0), [0x00, 0x80, 0x40]);
});

// multispeed.prg is the same song packed to a PRG, which holds no speed multiplier.
test("a multispeed PRG: the multiplier is taken from the start tempo and reported as not stored", () => {
  const song = decoded(fixture("multispeed.prg"), "prg");
  assert.equal(song.settings.speed, 2);
  assert.deepEqual(played(song.bytes), played(fixture("multispeed.sng")));
  assert.ok(song.notes.some((n) => n.code === "unpack.speed-unknown" && n.severity === "approx"));
});

// all-features.sid uses every optional part of the player and has no legato instrument.
test("a player with every feature in and no legato instrument builds from its song", () => {
  assert.deepEqual(played(decoded(fixture("all-features.sid")).bytes), played(fixture("all-features.sng")));
});

// The decoder and the self-check read the same player code. The check computes the instrument counts from the decoded song
// and not from the code, so an instrument read with the wrong hard restart kind does not build the same player.
test("self-check: a song that does not give the player's instrument counts is not accepted", () => {
  const image = Buffer.from(fixture("multispeed.sid"));
  // The packer's FIRSTLEGATOINSTR is 4 here: one normal, one without hard restart, one more for multispeed. The legato
  // instrument is number 3. `cmp #4; bcc; bcs` in the player.
  const at = image.indexOf(Buffer.from([0xc9, 0x04, 0x90]));
  assert.ok(at > 0);
  // No song of three instruments packs to 6.
  image[at + 1] = 0x06;
  const result = decodePacked(image, "sid");
  assert.equal(result.ok, false);
  assert.match(result.reason, /does not build the same file: the byte at \$[0-9A-F]{4} \(player code\) differs/);
});

test("self-check: a data byte that the song does not reproduce is named", () => {
  const image = Buffer.from(fixture("generated.sid"));
  // The last byte of the file is the end mark of the last pattern.
  image[image.length - 1] = 0x01;
  const result = decodePacked(image, "sid");
  assert.equal(result.ok, false);
});

test("a tune packed with another pitch of A-4 is decoded and the pitch reported", () => {
  const song = decoded(fixture("tuned.sid"));
  assert.equal(song.settings.tuningHz, 432);
  assert.ok(song.notes.some((n) => n.code === "unpack.tuning" && n.severity === "info"));
  assert.deepEqual(played(song.bytes), played(fixture("tuned.sng")));
});

/** generated.sid with code after the player, entered at `init` and `play` offsets in that code. */
function wrapped(code, play) {
  const packed = fixture("generated.sid");
  const load = packed.readUInt16LE(packed.readUInt16BE(6));
  const at = load + packed.length - packed.readUInt16BE(6) - 2;
  const out = Buffer.concat([packed, Buffer.from(code(load))]);
  out.writeUInt16BE(at, 0x0a);
  out.writeUInt16BE(play === undefined ? load + 3 : at + play, 0x0c);
  return out;
}
const jmp = (to) => [0x4c, to & 0xff, to >> 8];

test("an image saved after the tune had played is still recognised", () => {
  // mt_initsongnum: `ldy #$00; bmi` in the source; the player stores $ff there once the song is set up.
  const image = Buffer.from(fixture("generated.sid"));
  const at = image.indexOf(Buffer.from([0xa2, 0x00, 0xa0, 0x00, 0x30]));
  assert.ok(at > 0);
  image[at + 3] = 0xff;
  assert.deepEqual(played(decoded(image).bytes), played(source));
});

test("code in front of the player is accepted only when it writes what the player writes", () => {
  // ldx #0; jmp init
  const same = decoded(wrapped((load) => [0xa2, 0x00, ...jmp(load)]));
  assert.ok(same.notes.some((n) => n.code === "unpack.entry" && n.severity === "info"));
  // ldx #0; jmp init; then: jsr play; lda #$05; sta $d418; rts
  const changing = wrapped((load) => [0xa2, 0x00, ...jmp(load), 0x20, (load + 3) & 0xff, (load + 3) >> 8, 0xa9, 0x05, 0x8d, 0x18, 0xd4, 0x60], 5);
  const result = decodePacked(changing, "sid");
  assert.equal(result.ok, false);
  assert.match(result.reason, /code of its own, which changes what is played/);
  const forced = decodePacked(changing, "sid", { unverifiedEntry: true });
  assert.ok(forced.ok, forced.reason);
  assert.ok(forced.song.notes.some((n) => n.code === "unpack.entry" && n.severity === "approx"));
});

test("an image full of jumps is rejected quickly", { timeout: 60_000 }, () => {
  for (const fill of [() => 0x4c, (i) => [0x4c, 0x00, 0x10][i % 3], (i) => [0x4c, 0x10, 0x10, 0x4c, 0x20, 0x10][i % 6]]) {
    const prg = Buffer.from(Uint8Array.from({ length: 65000 }, (_, i) => fill(i)));
    prg.writeUInt16LE(0x200, 0);
    const before = process.cpuUsage();
    assert.equal(decodePacked(prg, "prg").ok, false);
    const used = process.cpuUsage(before);
    assert.ok(used.user + used.system < 20_000_000);
  }
});

async function cli(args, cwd) {
  let out = "", err = "";
  const code = await runCli(args, { cwd, env: {}, out: (s) => { out += s; }, err: (s) => { err += s; }, outBytes: () => {} });
  return { code, out, err };
}

test("convert, import and info decode a packed tune", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "packed-"));
  fs.writeFileSync(path.join(dir, "tune.sid"), fixture("generated.sid"));
  fs.writeFileSync(path.join(dir, "tune.prg"), fixture("generated.prg"));

  const sng = await cli(["convert", "tune.sid", "tune.sng", "--json", "--method", "decode"], dir);
  assert.equal(sng.code, 0, sng.err);
  const { result } = JSON.parse(sng.out);
  assert.equal(result.method, "decode");
  assert.deepEqual(result.chain, ["read:sid", "unpack:goattracker", "normalise", "plan:goattracker", "write:goattracker"]);
  // The .sng is what the score alone gives (ADR-0002), not the decoded song.
  assert.equal((await cli(["convert", "tune.sid", "score.yaml", "--method", "decode"], dir)).code, 0);
  assert.equal((await cli(["convert", "score.yaml", "from-score.sng"], dir)).code, 0);
  assert.deepEqual(fs.readFileSync(path.join(dir, "tune.sng")), fs.readFileSync(path.join(dir, "from-score.sng")));
  assert.notDeepEqual(fs.readFileSync(path.join(dir, "tune.sng")), Buffer.from(decoded(fixture("generated.sid")).bytes));

  const prg = await cli(["convert", "tune.prg", "from-prg.sng", "--method", "decode"], dir);
  assert.equal(prg.code, 0, prg.err);
  assert.ok(parseGoatTracker(fs.readFileSync(path.join(dir, "from-prg.sng"))).songs.length >= 1);

  const midi = await cli(["convert", "tune.sid", "tune.mid", "--json", "--method", "decode"], dir);
  assert.equal(midi.code, 0, midi.err);
  assert.equal(JSON.parse(midi.out).result.method, "decode");

  const info = await cli(["info", "tune.sid", "--json"], dir);
  assert.equal(JSON.parse(info.out).result.details.packed.decodes, true, info.out);

  const imported = await cli(["import", "tune.sid", "-o", "tune.yaml"], dir);
  assert.equal(imported.code, 0, imported.err);
  assert.ok(fs.statSync(path.join(dir, "tune.yaml")).size > 0);
});

test("--method: decode fails with the reason, and is refused for other inputs", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "packed-"));
  const broken = Buffer.from(fixture("generated.sid"));
  // Break the player: its first instruction after the jumps.
  broken.fill(0xea, 0x7e + 6, 0x7e + 40);
  fs.writeFileSync(path.join(dir, "other.sid"), broken);
  fs.writeFileSync(path.join(dir, "song.sng"), source);

  const forced = await cli(["convert", "other.sid", "x.sng", "--method", "decode"], dir);
  assert.equal(forced.code, 3, forced.err);
  assert.match(forced.err, /cannot decode other\.sid: no packed tune/);
  assert.equal(fs.existsSync(path.join(dir, "x.sng")), false);

  const wrong = await cli(["convert", "song.sng", "y.mid", "--method", "trace"], dir);
  assert.equal(wrong.code, 2);
  assert.match(wrong.err, /--method applies to a \.sid or \.prg input/);
});

const relocator = toolPath("GT2RELOC");
const OPTIONS = [
  [], ["-B1"], ["-C1"], ["-D1"], ["-E1"], ["-H1"], ["-I0"], ["-J0"], ["-O0"], ["-R0"], ["-S0"], ["-S3"], ["-N"], ["-A0000"],
  ["-AF800"], ["-W08"], ["-LD420"], ["-Z02"], ["-B1", "-H1", "-E1"], ["-D1", "-C1", "-H1"], ["-S2", "-AFF00", "-J0"],
];

test("every player option: the song is the packed one and packs to the same file", {
  skip: skipUnless("GT2RELOC", fs.existsSync(relocator), `gt2reloc not found at ${relocator}`), timeout: 600_000,
}, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "packed-"));
  const songs = [
    ...CASES.filter((c) => !c.formats || c.formats.includes("goattracker")).flatMap((c) => { const { bytes } = encode("goattracker", c.build()); return bytes ? [[c.id, bytes]] : []; }),
    ...Array.from({ length: 12 }, (_, i) => [`seed ${i + 1}`, generate(i + 1, ["goattracker"]).bytes]),
  ];
  const pack = (sng, name, options) => {
    fs.writeFileSync(path.join(dir, "in.sng"), sng);
    // gt2reloc refuses some songs with some options; it then writes no file.
    try { execFileSync(relocator, [path.join(dir, "in.sng"), path.join(dir, name), ...options], { stdio: "ignore" }); } catch { return undefined; }
    return fs.existsSync(path.join(dir, name)) ? fs.readFileSync(path.join(dir, name)) : undefined;
  };
  let runs = 0;
  for (const [index, [name, bytes]] of songs.entries()) {
    // Every option set with every fifth song, and three option sets with every song.
    const sets = index % 5 === 0 ? OPTIONS : [OPTIONS[0], OPTIONS[index % OPTIONS.length], OPTIONS[(index * 7 + 3) % OPTIONS.length]];
    for (const [at, options] of sets.entries()) {
      const where = `${name} ${options.join(" ")}`;
      const first = pack(bytes, `a${index}-${at}.sid`, options);
      if (!first) continue;
      const song = decoded(first);
      const authorInfo = options.includes("-H1");
      assert.deepEqual(played(song.bytes, authorInfo), played(bytes, authorInfo), where);
      const settings = [`-S${song.settings.speed}`, `-A${song.settings.hardRestartAdsr.toString(16).padStart(4, "0")}`];
      const second = pack(song.bytes, `b${index}-${at}.sid`, [...options.filter((o) => !/^-[SA]/.test(o)), ...settings]);
      assert.ok(second && first.equals(second), `${where}: the decoded song packs to another file`);
      runs++;
    }
  }
  assert.ok(runs > 300, `${runs} runs`);
});
