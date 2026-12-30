import test from "#test/runner";
import assert from "#test/assert";
import { readFileSync, readdirSync } from "node:fs";
import { basename, join, relative, sep } from "node:path";
import { parseSidFile, writeSidFile } from "../src/sidFile.js";
import { createLibsidplayfpEngine } from "../src/engine/libsidplayfp.js";

// Point SID_V5_EXAMPLES at the extracted root of Wilfred Bos's SID_File_Format_V5_examples.7z.
const root = process.env.SID_V5_EXAMPLES;
const skip = root ? false : "Set SID_V5_EXAMPLES to the extracted example archive";
const files = root ? readdirSync(root, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile() && entry.name.endsWith(".sid"))
  .map(entry => join(entry.parentPath, entry.name))
  .sort() : [];

test("Bos v5 headers and C64 data survive reading and writing", { skip }, () => {
  assert.equal(files.length, 59);
  const counts = { timed: 0, multiSid: 0, fm: 0, reversePan: 0 };
  let subtunes = 0;
  for (const file of files) {
    const sid = readFileSync(file);
    const name = basename(file);
    const folders = relative(root, file).split(sep).slice(0, -1);
    const offset = sid.readUInt16BE(6);
    const songs = sid.readUInt16BE(14);
    subtunes += songs;
    const timed = folders.includes("With Songlengths") || folders.includes("Songlength not in memory test");
    const end = sid.length - (timed ? 4 * songs : 0);
    const lengths = Array.from({ length: timed ? songs : 0 }, (_, index) => {
      const digits = sid.toString("hex", end + index * 4, end + index * 4 + 4);
      return Number(digits.slice(0, 2)) * 60000 + Number(digits.slice(2, 4)) * 1000 + Number(digits.slice(4));
    });
    const chips = Number(name.match(/_(\d+)SID\.sid$/)?.[1] ?? 1);
    // Only Tuneful Eight alternates $20 and $60 steps in this set.
    const bases = Array.from({ length: chips }, (_, i) =>
      0xd400 + (chips === 8 ? Math.floor(i / 2) * 0x80 + (i % 2) * 0x20 : i * 0x20));
    const fm = folders.includes("FM OPL");
    const text = sid.toString("latin1", 22, 118);
    // A full 32-byte author can abut the release without a separator.
    const parts = text.split("\0").filter(Boolean);
    const fields = parts.length === 3 ? parts
      : [0, 32, 64].map(offset => text.slice(offset, offset + 32).split("\0")[0]);
    const parsed = parseSidFile(sid);
    assert.equal(parsed.version, 5, file);
    assert.equal(parsed.songs, songs, file);
    assert.equal(parsed.startSong, sid.readUInt16BE(16), file);
    assert.equal(parsed.initAddress, sid.readUInt16BE(10), file);
    assert.equal(parsed.playAddress, sid.readUInt16BE(12), file);
    assert.equal(parsed.speed, sid.readUInt32BE(18), file);
    assert.deepEqual(parsed.warnings, [], file);
    assert.deepEqual([parsed.name, parsed.author, parsed.released], fields, file);
    assert.deepEqual(parsed.sidAddresses, bases, file);
    if (name === "4SID_Example-Tune_4SID.sid") {
      assert.equal(parsed.v5.panLayout, "center-first");
      assert.equal(parsed.v5.panMode, "reverse");
      counts.reversePan++;
    }
    assert.equal(parsed.v5.fmOpl, fm, file);
    assert.deepEqual(parsed.v5.songLengthsMs ?? [], lengths, file);
    const headerLoad = sid.readUInt16BE(8);
    assert.equal(parsed.loadAddress, headerLoad || sid.readUInt16LE(offset), file);
    const expectedPayload = sid.subarray(offset + (headerLoad ? 0 : 2), end);
    const { payload, ...header } = parsed;
    assert.ok(expectedPayload.equals(payload), file);
    const { payload: writtenPayload, ...writtenHeader } = parseSidFile(writeSidFile(parsed));
    assert.deepEqual(writtenHeader, header, file);
    assert.ok(expectedPayload.equals(writtenPayload), file);
    if (timed) counts.timed++;
    if (chips > 1) counts.multiSid++;
    if (fm) counts.fm++;
  }
  assert.deepEqual(counts, { timed: 15, multiSid: 23, fm: 21, reversePan: 2 });
  assert.equal(subtunes, 133);
});

for (const emulation of ["sidlite", "residfp"]) {
  test(`Bos v5 examples produce sustained PCM (${emulation})`, { skip, timeout: 600_000 }, async () => {
    const engine = createLibsidplayfpEngine({ emulation });
    const seconds = 4;
    const sampleRate = 44_100;
    assert.equal(files.length, 59);
    for (const file of files) {
      const sid = readFileSync(file);
      for (let song = 1; song <= sid.readUInt16BE(14); song++) {
        const label = `${file} song ${song}`;
        const result = await engine.render({ sid, song, seconds, sampleRate })
          .catch(cause => { throw new Error(`Unable to render ${label}`, { cause }); });
        assert.equal(result.engine.emulation, emulation, label);
        assert.equal(result.samples.length, seconds * sampleRate, label);
        const later = result.samples.subarray(2 * sampleRate);
        assert.ok(later.some(sample => sample !== later[0]), label);
      }
    }
  });

  test(`Bos eight-SID example writes to all chips and renders stereo (${emulation})`, { skip }, async () => {
    const sid = readFileSync(join(root, "Multi SID", "Tuneful_Eight_8SID.sid"));
    const engine = createLibsidplayfpEngine({ emulation });
    const { records, samples } = await engine.trace({ sid, seconds: 2, channels: 2 });
    const chips = new Set();
    for (let i = 0; i < records.length; i += 4) {
      if (records[i + 2] !== 0) chips.add(records[i]);
    }
    assert.deepEqual(chips, new Set([0, 1, 2, 3, 4, 5, 6, 7]));
    assert.ok(samples.some((sample, i) => i % 2 === 0 && sample !== samples[i + 1]));
  });
}
