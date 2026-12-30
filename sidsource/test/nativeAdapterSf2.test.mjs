// The native adapter of SID Factory II: original songs, saved with the drivers of the pinned upstream sources.
import test from "#test/runner";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { parseSidSource } from "../src/sidsource.js";
import { exportSf2 } from "../src/interchange/sf2Export.ts";
import { parseSf2, SF2, setCell, tableOf, writeSf2 } from "../src/interchange/sf2.ts";
import { loadSf2, sf2Adapter } from "../src/verify/native/adapters/sf2.ts";
import { SF2_DRIVERS } from "../src/verify/native/adapters/driverHashes.ts";
import { skipUnless, toolPath } from "./helpers/differentialTools.mjs";
import { sf2File } from "./helpers/sf2Fixtures.mjs";
import { driverFile } from "./helpers/sf2DriverFixtures.mjs";
import { readSf2File } from "../src/verify/native/adapters/sf2File.ts";
import { NOTES, assertBar, assertRepeatable, midiOf, score } from "./helpers/nativeAdapterSongs.mjs";

const DRIVERS = path.join(toolPath("SIDSOURCE_SF2_DIR"), "SIDFactoryII/drivers");
const skip = skipUnless("SIDSOURCE_SF2_DIR", fs.existsSync(DRIVERS), "the SID Factory II drivers are not available");
const driver = (name) => fs.readFileSync(path.join(DRIVERS, `sf2driver${name}.prg`));
const song = (name = "11_05", chips = 1) => exportSf2(parseSidSource(score(chips)), { driver: driver(name) }).bytes;
const load = (bytes) => {
  const project = loadSf2(bytes);
  assert.equal(project.reason, undefined, project.message);
  return project;
};
const changed = (bytes, change) => {
  const parsed = parseSf2(bytes);
  change(parsed);
  return writeSf2(parsed);
};
const notes = (up = 0) => NOTES.map((voice) => voice.map((n) => midiOf(n) + up));

/**
 * Adds a second song whose voices are those of the first in another order, laid out as the editor does: the order lists
 * of all songs in one run, then the sequences. The auxiliary data names two songs and the region NTSC.
 */
function twoSongs(bytes, order) {
  return changed(bytes, (sf) => {
    const { image, music } = sf, size = music.orderListSize, shift = music.tracks * size;
    const data = image.slice(music.sequence0, sf.end);
    image.set(data, music.sequence0 + shift);
    order.forEach((from, to) => image.copyWithin(music.orderList1 + shift + to * size, music.orderList1 + from * size, music.orderList1 + (from + 1) * size));
    for (let n = 0; n < music.sequenceCount; n++) {
      const at = (image[music.sequencePointersLow + n] | (image[music.sequencePointersHigh + n] << 8)) + shift;
      image[music.sequencePointersLow + n] = at & 255;
      image[music.sequencePointersHigh + n] = at >> 8;
    }
    image.set([(music.sequence0 + shift) & 255, (music.sequence0 + shift) >> 8], music.fieldAddresses.sequence0);
    const aux = sf.end + shift;
    // Entries of type, version, size and data: songs (count, selected), hardware preferences (6581, NTSC), end.
    image.set([5, 2, 0, 2, 0, 2, 0, 2, 1, 0, 2, 0, 0, 1, 0, 0, 0, 0, 0], aux);
    image.set([aux & 255, aux >> 8], 0x0ffb);
    sf.end = aux + 19;
  });
}

test("SID Factory II adapter plays a project on the calls its driver defines", { skip }, async () => {
  const bytes = song();
  const project = await sf2Adapter.load(bytes, { env: {} });
  assert.equal(project.subtunes.length, 1);
  assert.equal(project.subtunes[0].startupCalls, 4);
  assert.deepEqual(project.assumptions.map((a) => [a.field, a.value]), [["clock", "PAL"], ["sidModel", "8580"]]);
  assertBar(project.subtunes[0], notes());
  assertRepeatable(() => load(bytes));
});

test("SID Factory II adapter selects the order lists of every song and reads the hardware preferences", { skip }, () => {
  const bytes = twoSongs(song(), [2, 0, 1]);
  const project = load(bytes);
  assert.equal(project.subtunes.length, 2);
  assert.deepEqual(project.assumptions, []);
  const [first] = project.subtunes;
  assert.deepEqual([first.image.clock, first.image.cyclesPerCall, first.image.sidModels], ["NTSC", 17095, ["6581"]]);
  // The same registers are higher notes at the NTSC clock: 0.65 semitones.
  assertBar(first, notes(1));
  assertBar(project.subtunes[1], [2, 0, 1].map((v) => notes(1)[v]));
  assertRepeatable(() => load(bytes));
});

test("SID Factory II adapter plays both SIDs of a multi-SID project", { skip }, () => {
  const bytes = song("11_05_2sid", 2);
  const [subtune] = load(bytes).subtunes;
  assert.deepEqual(subtune.image.sidAddresses, [0xd400, 0xd420]);
  assertBar(subtune, [...notes(), ...notes(12)]);
  assertRepeatable(() => load(bytes));
});

test("every SID Factory II driver of the pinned sources is a pinned driver", { skip }, () => {
  const files = fs.readdirSync(DRIVERS).filter((name) => name.endsWith(".prg"));
  assert.ok(files.length >= 23);
  for (const name of files) assert.equal(load(fs.readFileSync(path.join(DRIVERS, name))).subtunes.length, 1, name);
});

test("SID Factory II adapter refuses a changed driver instruction and ignores saved driver variables", { skip }, () => {
  const bytes = song();
  const pin = SF2_DRIVERS.find((p) => p.sha256 === load(bytes).player.sha256);
  const flip = (address) => changed(bytes, (sf) => { sf.image[address] ^= 1; });
  // Code, the last constant byte, and the operand of the init jump.
  for (const address of [0x1010, 0x1000 + pin.length - 1, 0x1001]) assert.equal(loadSf2(flip(address)).reason, "player-unverified", address.toString(16));
  // The first variable and an operand the driver rewrites.
  for (const address of [0x1000 + pin.length, 0x1000 + pin.patched[0]]) assert.equal(load(flip(address)).subtunes.length, 1, address.toString(16));
});

test("SID Factory II adapter reports damaged files and files without a pinned driver", () => {
  const bytes = sf2File({ tracks: [[[0, 0]], [[0, 0]], [[0, 0]]] });
  assert.equal(loadSf2(bytes).reason, "player-unverified");
  assert.equal(loadSf2(bytes.subarray(0, 40)).reason, "no-adapter");
  assert.equal(loadSf2(Buffer.from("not a song")).reason, "no-adapter");
});

test("the restart window of a driver 11 instrument follows its hard restart flag", { skip }, () => {
  const envelope = [0x12, 0x34];
  const windowWith = (flags) => {
    const bytes = changed(song(), (sf) => {
      const table = tableOf(sf, SF2.TABLE.Instruments);
      for (const [column, value] of [...envelope, flags].entries()) setCell(sf, table, 5, column, value);
    });
    return load(bytes).subtunes[0].restartWindow({ sid: 0, voice: 0, call: 8, attackDecay: envelope[0], sustainRelease: envelope[1] }, 1);
  };
  assert.deepEqual([windowWith(0x80), windowWith(0x00)], [2, 0]);
});

test("drivers that restart every instrument have the window for any envelope; an unknown layout has none", { skip }, () => {
  const window = (name) => load(driver(name)).subtunes[0].restartWindow({ sid: 0, voice: 0, call: 8, attackDecay: 0x12, sustainRelease: 0x34 }, 1);
  assert.deepEqual(["12_00", "13_00", "15_00", "16_00", "_np20_00"].map(window), [2, 2, 2, 2, 0]);
});

// The tests below need no SID Factory II: a stand-in for the driver code is added to the pins for one test.
const CODE = Array.from({ length: 0x40 }, (_, i) => (i * 7 + 1) & 255);
const PATCHED = 0x10;

/** The offset of a memory address in a file of `driverFile`, which loads at $0C00. */
const offset = (address) => 2 + address - 0x0c00;

/** A file of driver `major` with the stand-in code and, with `aux`, the auxiliary data of the editor at $1080. */
function standIn(major, options = {}, aux) {
  const bytes = driverFile(major, options);
  bytes.set(CODE, offset(0x1000));
  if (aux) {
    bytes.set([0x80, 0x10], offset(0x0ffb));
    bytes.set(aux, offset(0x1080));
  }
  return bytes;
}

async function withStandIn(use) {
  const code = Uint8Array.from(CODE);
  code[PATCHED] = 0;
  const sha256 = createHash("sha256").update(code).digest("hex");
  const pins = SF2_DRIVERS.length;
  // The order list pointers lie behind the tables, whose sizes differ between the drivers.
  for (const [major, columns] of [[12], [13], [14], [14, { 1: 2 }], [15], [16], [20]]) {
    const { orderPointersLow, orderPointersHigh } = readSf2File(standIn(major, { columns }));
    SF2_DRIVERS.push({ version: "stand-in", tracks: 3, length: CODE.length, patched: [PATCHED], orderPointersLow, orderPointersHigh, sha256 });
  }
  try { return await use(); } finally { SF2_DRIVERS.length = pins; }
}

test("stand-in driver: changed code is refused, a rewritten operand is not", async () => {
  await withStandIn(() => {
    const flip = (address) => { const bytes = standIn(12); bytes[offset(address)] ^= 1; return bytes; };
    assert.equal(load(flip(0x1000 + PATCHED)).subtunes.length, 1);
    for (const address of [0x1000, 0x1000 + CODE.length - 1]) assert.equal(loadSf2(flip(address)).reason, "player-unverified", address.toString(16));
  });
});

test("stand-in driver: every song gets its own order lists, and the hardware preferences set clock and SID model", async () => {
  await withStandIn(async () => {
    const plain = load(standIn(12));
    assert.deepEqual([plain.subtunes[0].image.clock, plain.subtunes[0].image.sidModels, plain.subtunes[0].image.cyclesPerCall, plain.subtunes[0].startupCalls], ["PAL", ["8580"], 19656, 4]);
    assert.deepEqual(plain.assumptions.map((a) => a.field), ["clock", "sidModel"]);
    // Hardware preferences (6581, NTSC), a song list of two songs and the end entry.
    const bytes = standIn(12, {}, [2, 1, 0, 2, 0, 0, 1, 5, 1, 0, 2, 0, 2, 0, 0, 0, 0, 0, 0]);
    const project = load(bytes);
    assert.deepEqual(project.assumptions, []);
    assert.equal(project.subtunes.length, 2);
    const { orderPointersLow, orderPointersHigh, orderList1 } = readSf2File(bytes);
    project.subtunes.forEach(({ image }, song) => {
      assert.deepEqual([image.a, image.clock, image.sidModels, image.cyclesPerCall], [song, "NTSC", ["6581"], 17095]);
      const memory = image.memory[0].data;
      assert.deepEqual([0, 1, 2].map((track) => memory[orderPointersLow + track] | (memory[orderPointersHigh + track] << 8)),
        [0, 1, 2].map((track) => orderList1 + (song * 3 + track) * 256), `song ${song}`);
    });
    assert.equal((await sf2Adapter.load(bytes, { env: {}, signal: AbortSignal.abort() })).reason, "timeout");
  });
});

test("stand-in driver: the restart window follows the driver version and, in drivers 11 and 14, the instrument flag", async () => {
  await withStandIn(() => {
    const window = (bytes, attackDecay = 0x12, sustainRelease = 0x34) =>
      load(bytes).subtunes[0].restartWindow({ sid: 0, voice: 0, call: 8, attackDecay, sustainRelease }, 1);
    const tables = { 1: { 1: [0x12, 0x34, 0x80], 2: [0x56, 0x78, 0x00] } };
    assert.deepEqual([12, 13, 15, 16].map((major) => window(standIn(major))), [2, 2, 2, 2]);
    assert.deepEqual([window(standIn(14, { tables })), window(standIn(14, { tables }), 0x56, 0x78)], [2, 0]);
    assert.equal(window(standIn(14, { tables, columns: { 1: 2 } })), 0, "a table without a flags column");
    assert.equal(window(standIn(20)), 0, "a driver without a known flag");
  });
});

test("damaged auxiliary data is reported before the driver is looked at", () => {
  const message = (aux, options) => {
    const failure = loadSf2(standIn(12, options, aux));
    assert.equal(failure.reason, "no-adapter");
    return failure.message;
  };
  assert.match(message([2, 1, 0, 0xff, 0xff]), /runs past the end of the file/);
  // Seventeen empty entries and no end entry.
  assert.match(message(Array.from({ length: 18 }, () => [3, 1, 0, 0, 0]).flat()), /has no end/);
  assert.match(message([5, 1, 0, 2, 0, 200, 0, 0, 0, 0, 0, 0]), /do not fit in memory/);
});
