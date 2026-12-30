// The `project` check must see a change in every byte that means something: each byte of a small file is changed in turn
// and the changed file is compared with the original. What a byte means is taken from the file layouts, not from the
// readers.
import test from "#test/runner";
import assert from "#test/assert";
import { compareModels, PROJECT_READERS } from "../src/verify/native/project/compare.ts";
import { BASE, sng } from "./helpers/projectKit.mjs";
import { HAND, HAND_SWS } from "./helpers/swmKit.mjs";
import { A, ctFile, structureSong } from "./helpers/ctFixtures.mjs";
import { L, structureSf2 } from "./helpers/sf2Fixtures.mjs";

/** The offsets among `offsets` whose change passes. */
function passing(format, plain, offsets, wrap = (bytes) => bytes) {
  const read = (bytes) => PROJECT_READERS[format](wrap(bytes));
  const source = read(plain);
  return offsets.filter((offset) => {
    const changed = Uint8Array.from(plain);
    changed[offset] ^= 1;
    let candidate;
    try {
      candidate = read(changed);
    } catch (error) {
      if (!error.reason) throw error;
      return false;
    }
    return compareModels(source, candidate).status === "PASS";
  });
}
const range = (from, length) => Array.from({ length }, (_, i) => from + i);

test("GoatTracker: only text behind its end and the unused bytes of pattern end rows can change unseen", () => {
  const song = BASE();
  const bytes = sng(song);
  const unused = [];
  const behind = (at, size, text) => unused.push(...range(at + text.length + 1, size - text.length - 1));
  behind(4, 32, song.title);
  behind(36, 32, song.author);
  behind(68, 32, song.copyright);
  // Subtune count, three order lists (length, entries, end, position), instrument count.
  const instruments = 101 + song.subtunes[0].reduce((n, list) => n + list.length + 3, 0) + 1;
  song.instruments.forEach((instrument, i) => behind(instruments + i * 25 + 9, 16, instrument.name));
  let end = bytes.length;
  for (const rows of [...song.patterns].reverse()) {
    unused.push(...range(end - 3, 3));
    end -= 1 + (rows.length + 1) * 4;
  }
  assert.deepEqual(passing("goattracker", bytes, range(0, bytes.length)), unused.sort((a, b) => a - b));
});

test("SID-Wizard: only the load address and the unused header bytes can change unseen", () => {
  // Offsets 17 and 18 of the header are obsolete, 21 to 23 are free; 22 is the second SID of a stereo module.
  const header = (list) => [0, 1, ...list.map((n) => n + 2)];
  assert.deepEqual(passing("sidwizard", HAND(), range(0, HAND().length)), header([17, 18, 21, 22, 23]));
  assert.deepEqual(passing("sidwizard", HAND_SWS(), range(0, HAND_SWS().length)), header([17, 18, 21, 23]));
});

test("CheeseCutter: every byte of the song's elements is seen", () => {
  const data = structureSong();
  const title = 65536 + 261;
  const meaningful = [
    ...range(65536, 6), ...range(65536 + 37, 2), ...range(title, 96),
    ...[0, 1, 2].flatMap((n) => range(0, 8).map((c) => A.inst + c * 48 + n)),
    ...range(A.arp1 + 1, 7), ...range(A.arp2 + 1, 7), ...range(A.puls, 8), ...range(A.filt, 4), ...range(A.chord, 4), A.cmd1 + 1, A.cmd1 + 65, A.cmd1 + 129,
    ...[1, 2, 3].flatMap((n) => range(A.seq0 + n * 256, 16 * 4 + 1)),
    // Order lists of the first subtune: four, three and two entries and the end marker.
    ...[[0, 5], [1, 4], [2, 3]].flatMap(([voice, pairs]) => range(65536 + 261 + 160 + 2048 + voice * 1024, pairs * 2)),
    // Editor memory outside the tables, and the pointers to the tables.
    0x0e00, 0x1000, 0xc000, 0xfffe, ...range(0xfa0 + 2 * 18, 2),
  ];
  assert.deepEqual(passing("cheesecutter", data, meaningful, ctFile), []);
  // The copies that the editor overwrites when it loads a song are not part of it.
  const overwritten = [A.track1, A.track2 + 5, A.track3 + 1023, A.seq0 + 256 + 200];
  assert.deepEqual(passing("cheesecutter", data, overwritten, ctFile), overwritten);
});

test("SID Factory II: every byte of the song's elements and of the driver is seen", () => {
  const bytes = structureSf2();
  const at = (address) => address - L.load + 2;
  const cells = (base, rows, columns, used) => used.flatMap((row) => range(0, columns).map((column) => at(base + column * rows + row)));
  const list = (address, end) => {
    let length = 0;
    while (bytes[at(address) + length] !== end) length++;
    return range(at(address), length + (end === 0xff ? 2 : 1));
  };
  const meaningful = [
    // Load address, header blocks and other driver memory.
    ...range(0, 120), at(0x1000), at(L.oplo), at(L.seqhi + 5), at(0x0ffb),
    ...cells(L.instr, 32, 6, [0, 1, 2]), ...cells(L.wave, 256, 2, range(0, 6)), ...cells(L.pulse, 256, 3, [1, 2, 3]),
    ...cells(L.filter, 256, 3, [1, 2, 3]), ...cells(L.arp, 256, 1, [2, 3, 4, 5]), ...cells(L.cmd, 64, 3, [0, 1]),
    ...cells(L.tempo, 256, 1, [0, 1, 2]), ...cells(L.init, 32, 2, [0]),
    ...[0, 1, 2].flatMap((track) => list(L.ol1 + track * 256, 0xff)),
    ...[1, 2, 3].flatMap((n) => list(L.seq0 + n * 256, 0x7f)),
  ];
  assert.deepEqual(passing("sf2", bytes, meaningful), []);
  const behind = [at(L.ol1 + 200), at(L.seq0 + 256 + 200)];
  assert.deepEqual(passing("sf2", bytes, behind), behind);
});
