// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// Tunes packed by SID Factory II: the driver is found by the hash of its code, and the song data is turned back into an
// .sf2 song. The result is accepted only when packing that song again gives the bytes of the file. The packer is described
// in sidFactoryLayout.ts.

import { readFileSync } from "node:fs";
import { captureExecution, FRAME_CYCLES } from "../../verify/native/execution.js";
import { parseSf2 } from "../sf2.js";
import { codeHash, dataStart, isIo, operands, type DriverLayout } from "./sidFactoryLayout.js";
import { PackedError, type PackedFormat, type PackedImage, type PackedNote, type PackedSong } from "./types.js";

/** Every SID Factory II driver is assembled for $1000. */
const CODE_TOP = 0x1000;
const AUX_POINTER = 0x0ffb;
const BLANK_SEQUENCE = [0x80, 0x00, 0x7f];
/** The code that the packer appends for a file with several songs; -1 stands for an operand. */
const MULTI_SONG = [
  0x85, -1, 0x0a, 0x18, 0x65, -1, 0xaa, 0xa0, 0x00, 0xbd, -1, -1, 0x99, -1, -1, 0xbd, -1, -1, 0x99, -1, -1,
  0xe8, 0xc8, 0xc0, 0x03, 0xd0, 0xee, 0xa5, -1, 0x4c, -1, -1,
];

let layouts: DriverLayout[] | undefined;
const driverLayouts = (): DriverLayout[] => layouts ??= JSON.parse(readFileSync(new URL("../../../data/sidfactory2-drivers.json", import.meta.url), "utf8")) as DriverLayout[];

const versionText = ([major, minor, revision]: DriverLayout["version"]): string => `${major}.${String(minor).padStart(2, "0")}.${revision}`;

function recognise(image: PackedImage, builds: readonly DriverLayout[]): DriverLayout | undefined {
  const hashes = new Map<number, string>();
  return builds.find((layout) => {
    if (image.data.length <= layout.size) return false;
    let hash = hashes.get(layout.codeSize);
    if (hash === undefined) hashes.set(layout.codeSize, (hash = codeHash(image.data.subarray(0, layout.codeSize))));
    return hash === layout.sha256;
  });
}

/** One section of the data: where the editor keeps it and, once known, where the packed tune has it. */
interface Section { source: number; table?: number; column?: number; pointers?: "orderLow" | "orderHigh" | "sequenceLow" | "sequenceHigh"; length?: number; at?: number }

function sectionsOf(layout: DriverLayout): Section[] {
  const m = layout.music;
  const sections: Section[] = layout.tables.flatMap((t, table) => Array.from({ length: t.columns }, (_, column) => ({ source: t.address + column * t.rows, table, column })));
  sections.push({ source: m.orderPointersLow, pointers: "orderLow", length: m.tracks }, { source: m.orderPointersHigh, pointers: "orderHigh", length: m.tracks }, { source: m.sequencePointersLow, pointers: "sequenceLow" }, { source: m.sequencePointersHigh, pointers: "sequenceHigh" });
  return sections.sort((a, b) => a.source - b.source);
}

/** The bytes of a list up to and with its end: $FE, or $FF and the position it loops to. */
function listLength(at: (i: number) => number, size: number): number {
  for (let i = 0; i < size; i++) {
    if (at(i) === 0xff) return i + 2;
    if (at(i) === 0xfe) return i + 1;
  }
  throw new PackedError("an order list has no end");
}

function sequenceLength(at: (i: number) => number, size: number): number {
  for (let i = 0; i < size; i++) if (at(i) === 0x7f) return i + 1;
  throw new PackedError("a sequence has no end");
}

/** The text of a header block: the screen codes of the mixed-case character set, ended by zero. */
const screenText = (value: string): number[] => [...Array.from(value, (c) => (c >= "a" && c <= "z" ? c.charCodeAt(0) - 0x60 : c.charCodeAt(0))), 0];
const words = (...values: number[]): number[] => values.flatMap((v) => [v & 255, (v >> 8) & 255]);

/**
 * The header blocks that the editor needs, at the load address its driver files have. The editor's colour and edit rules
 * are not part of them.
 */
function headerBlocks(layout: DriverLayout, sequence0: number): number[] {
  const m = layout.music;
  const block = (id: number, data: number[]): number[] => [id, data.length, ...data];
  const instruments = layout.tables.find((t) => t.type === 0x80)!;
  return [
    ...words(0x1337),
    ...block(1, [layout.type, ...words(layout.size), ...screenText(layout.name), ...words(CODE_TOP, layout.codeSize), ...layout.version]),
    ...block(2, words(...layout.common)),
    ...block(3, [...layout.tables.flatMap((t) => [t.type, t.id, t.textSize, ...screenText(t.name), t.layout, t.flags, 0xff, 0xff, 0xff, ...words(t.address, t.columns, t.rows), t.visible]), 0xff]),
    ...block(4, [instruments.columns, ...Array.from({ length: instruments.columns }, (_, i) => screenText(`Byte ${i}`)).flat()]),
    ...block(5, [m.tracks, ...words(m.orderPointersLow, m.orderPointersHigh), m.sequences, ...words(m.sequencePointersLow, m.sequencePointersHigh, m.orderListSize, m.orderList1, m.sequenceSize, sequence0)]),
    0xff,
  ];
}

interface Rebuilt { sf2: Uint8Array; songs: number; sequences: number }

/** The .sf2 song of a packed tune. */
function unpackSong(image: PackedImage, layout: DriverLayout): Rebuilt {
  const data = image.data, m = layout.music;
  const delta = (image.load - CODE_TOP) & 0xffff;
  const dataAt = CODE_TOP + layout.size;
  /** A byte of the tune by its address before relocation. */
  const byte = (address: number): number => {
    const value = data[address - CODE_TOP];
    if (value === undefined) throw new PackedError("the song data runs past the end of the file");
    return value;
  };
  const word = (address: number): number => byte(address) | (byte(address + 1) << 8);

  // The driver as it is assembled for $1000: absolute operands moved back, operands that point into the data restored.
  // A copy: `slice` of a Buffer would be a view of the file.
  const driver = Uint8Array.from(data.subarray(0, layout.size));
  const code = driver.subarray(0, layout.codeSize);
  const list = operands(code);
  const zeroPages = list.filter((o) => o.kind === "zeroPage").map((o) => code[o.at]!);
  const zeroPage = zeroPages.length ? Math.min(...zeroPages) : layout.zeroPage;
  const refs = new Map(layout.refs);
  const moved = new Map<number, number>();
  for (const { at, kind } of list) {
    if (kind === "zeroPage") driver[at] = (code[at]! - zeroPage + layout.zeroPage) & 255;
    if (kind !== "absolute") continue;
    const value = code[at]! | (code[at + 1]! << 8);
    if (isIo(value)) continue;
    const back = (value - delta) & 0xffff, address = refs.get(at);
    if (address !== undefined) moved.set(address, back);
    const restored = address ?? back;
    driver[at] = restored & 255;
    driver[at + 1] = restored >> 8;
  }

  // Several songs: init jumps to the appended code, which names the pointer tables of all lists and the old init.
  let songs = 1, patch = data.length;
  const init = driver[1]! | (driver[2]! << 8);
  if (driver[0] === 0x4c && init >= dataAt) {
    patch = init - CODE_TOP;
    if (MULTI_SONG.some((v, i) => v >= 0 && data[patch + i] !== v) || patch + MULTI_SONG.length !== data.length) throw new PackedError("init does not jump to the song selection that the packer appends");
    const low = (word(init + 10) - delta) & 0xffff, high = (word(init + 16) - delta) & 0xffff;
    const count = high - low;
    if (count <= 0 || count % m.tracks || low + 2 * count !== init) throw new PackedError("the table of order lists of the songs is damaged");
    songs = count / m.tracks;
    const original = (word(init + 30) - delta) & 0xffff;
    driver[1] = original & 255;
    driver[2] = original >> 8;
    patch = low - CODE_TOP;
  }

  // Where each section of the data starts. The code names most of them; the columns of a table have one length.
  const sections = sectionsOf(layout);
  for (const section of sections) section.at = moved.get(section.source);
  sections[0]!.at = dataAt;
  const low = sections.find((s) => s.pointers === "orderLow")!, high = sections.find((s) => s.pointers === "orderHigh")!;
  if (low.at === undefined || high.at === undefined) throw new PackedError("the code does not name the order list pointers");
  const firstList = ((byte(low.at) | (byte(high.at) << 8)) - delta) & 0xffff;
  const key = (s: Section): string => (s.table !== undefined ? `table ${s.table}` : s.pointers!.startsWith("sequence") ? "sequences" : "orders");
  const lengths = new Map<string, number>([["orders", m.tracks]]);
  for (let changed = true; changed;) {
    changed = false;
    let start = 0;
    for (let i = 1; i <= sections.length; i++) {
      const end = i === sections.length ? firstList : sections[i]!.at;
      if (end === undefined) continue;
      const between = sections.slice(start, i);
      const unknown = new Set(between.map(key).filter((k) => !lengths.has(k)));
      if (unknown.size === 1) {
        const [name] = unknown;
        const count = between.filter((s) => key(s) === name).length;
        const rest = end - sections[start]!.at! - between.reduce((sum, s) => sum + (lengths.get(key(s)) ?? 0), 0);
        if (rest <= 0 || rest % count) throw new PackedError("the data sections do not have equal columns");
        lengths.set(name!, rest / count);
        changed = true;
      }
      start = i;
    }
    // A known length places the sections next to a known start.
    for (let i = 1; i < sections.length; i++) {
      const before = sections[i - 1]!, length = lengths.get(key(before));
      if (sections[i]!.at === undefined && before.at !== undefined && length !== undefined) { sections[i]!.at = before.at + length; changed = true; }
    }
  }
  let end = dataAt;
  for (const section of sections) {
    const length = lengths.get(key(section));
    if (length === undefined) throw new PackedError("the length of a table cannot be read from the code");
    if (section.at !== end) throw new PackedError("the code names a data address that the table lengths do not give");
    if (section.table !== undefined && length > layout.tables[section.table]!.rows) throw new PackedError("a table has more rows than the driver");
    section.length = length;
    end += length;
  }
  if (end !== firstList) throw new PackedError("the order lists do not follow the pointer tables");
  const sequences = lengths.get("sequences")!;
  if (sequences > m.sequences) throw new PackedError("the tune has more sequences than the driver");

  const read = (length: number): Uint8Array => {
    const at = end - CODE_TOP;
    if (at + length > data.length) throw new PackedError("the song data runs past the end of the file");
    end += length;
    return data.subarray(at, at + length);
  };
  const lists = Array.from({ length: songs * m.tracks }, () => read(listLength((i) => byte(end + i), m.orderListSize)));
  const blocks = Array.from({ length: sequences }, () => read(sequenceLength((i) => byte(end + i), m.sequenceSize)));
  if (end - CODE_TOP !== patch) throw new PackedError(`the file has ${patch - (end - CODE_TOP)} bytes after the song data that the packer does not write`);

  // The song as the editor saves it.
  const memory = new Uint8Array(0x10000);
  const listsEnd = m.orderList1 + songs * m.tracks * m.orderListSize;
  const sequence0 = Math.max(m.sequence0, listsEnd);
  const version = layout.version;
  const load = version[0] === 11 ? 0x0d7e : 0x0dfe;
  const header = headerBlocks(layout, sequence0);
  if (load + header.length > AUX_POINTER) throw new PackedError("the header blocks do not fit in front of the driver");
  memory.set(header, load);
  memory.set(driver, CODE_TOP);
  for (const section of sections) {
    if (section.table !== undefined) memory.set(data.subarray(section.at! - CODE_TOP, section.at! - CODE_TOP + section.length!), section.source);
  }
  for (let t = 0; t < m.tracks; t++) {
    const address = m.orderList1 + t * m.orderListSize;
    memory[m.orderPointersLow + t] = address & 255;
    memory[m.orderPointersHigh + t] = address >> 8;
  }
  lists.forEach((bytes, i) => memory.set(bytes, m.orderList1 + i * m.orderListSize));
  // Every slot of the editor, as far as memory reaches; a slot that the tune does not have is blank.
  if (sequence0 + sequences * m.sequenceSize > 0xfff0) throw new PackedError("the sequences do not fit in the memory of the editor");
  for (let n = 0; n < m.sequences; n++) {
    const address = (sequence0 + n * m.sequenceSize) & 0xffff;
    memory[m.sequencePointersLow + n] = address & 255;
    memory[m.sequencePointersHigh + n] = address >> 8;
    if (n < sequences) memory.set(blocks[n]!, address);
    else if (n === sequences && address + 3 <= 0xfff0) memory.set(BLANK_SEQUENCE, address);
  }
  // Auxiliary data: the hardware of the file header and the number of songs.
  const aux: number[] = [];
  const entry = (type: number, v: number, body: number[]): void => { aux.push(type, ...words(v, body.length), ...body); };
  if (image.sid) entry(2, 1, [image.sid.model === "6581" ? 0 : 1, image.sid.clock === "NTSC" ? 1 : 0]);
  if (songs > 1) entry(5, 2, [songs, 0, ...Array.from({ length: songs }, () => 0)]);
  entry(0, 0, []);
  const auxAt = sequence0 + sequences * m.sequenceSize;
  if (auxAt + aux.length > 0x10000) throw new PackedError("the auxiliary data does not fit in memory");
  memory.set(aux, auxAt);
  memory[AUX_POINTER] = auxAt & 255;
  memory[AUX_POINTER + 1] = auxAt >> 8;
  const bytes = new Uint8Array(2 + auxAt + aux.length - load);
  bytes.set(words(load));
  bytes.set(memory.subarray(load, auxAt + aux.length), 2);
  return { sf2: bytes, songs, sequences };
}

/**
 * Packs an .sf2 song as the editor does, for a tune at `load` with the zero page from `zeroPage` on. The first packer
 * (2020) moved only operands that name the start of a section; `startsOnly` packs as it did.
 */
export function packSf2(bytes: Uint8Array, layout: DriverLayout, load: number, zeroPage: number, songs: number, startsOnly = false): Uint8Array {
  const song = parseSf2(bytes);
  const { image, music } = song;
  const delta = (load - CODE_TOP) & 0xffff;
  const slot = (n: number): number => (image[music.sequencePointersLow + n]! | (image[music.sequencePointersHigh + n]! << 8));

  // What the song uses, by the rules of the packer.
  const listAt = (i: number): number => music.orderList1 + i * music.orderListSize;
  let highestSequence = 0, highestInstrument = 0, highestCommand = 0;
  for (let i = 0; i < music.tracks * songs; i++) {
    for (let j = 0; j < music.orderListSize; j++) {
      const v = image[listAt(i) + j]!;
      if (v < 0x80) highestSequence = Math.max(highestSequence, v);
      else if (v === 0xff) break;
    }
  }
  for (let n = 0; n < music.sequenceCount; n++) {
    for (let j = 0; j < music.sequenceSize; j++) {
      const v = image[(slot(n) + j) & 0xffff]!;
      if (v === 0x7f) break;
      if (v >= 0xc0) highestCommand = Math.max(highestCommand, v & 0x3f);
      else if (v >= 0xa0) highestInstrument = Math.max(highestInstrument, v & 0x1f);
    }
  }
  const sections: Array<{ source: number; length: number }> = [];
  for (const t of song.tables) {
    let used = 0;
    if (t.id === 1) used = highestInstrument;
    else if (t.id === 0) used = highestCommand;
    else for (let r = 0; r < t.rows; r++) if (Array.from({ length: t.columns }, (_, c) => image[t.address + c * t.rows + r]).some((v) => v !== 0)) used = r;
    for (let c = 0; c < t.columns; c++) sections.push({ source: t.address + c * t.rows, length: used + 1 });
  }
  const sequences = highestSequence + 1;
  sections.push(
    { source: music.orderListPointersLow, length: music.tracks }, { source: music.orderListPointersHigh, length: music.tracks },
    { source: music.sequencePointersLow, length: sequences }, { source: music.sequencePointersHigh, length: sequences },
  );
  const lists = Array.from({ length: music.tracks * songs }, (_, i) => ({ source: listAt(i), length: listLength((j) => image[listAt(i) + j]!, music.orderListSize) }));
  const blocks = Array.from({ length: sequences }, (_, n) => ({ source: slot(n), length: sequenceLength((j) => image[slot(n) + j]!, music.sequenceSize) }));
  sections.sort((a, b) => a.source - b.source);
  const all = [...sections, ...lists, ...blocks];

  const start = dataStart(song);
  const places = new Map<object, number>();
  let at = start;
  for (const section of all) { places.set(section, at); at += section.length; }
  const patchSize = songs > 1 ? 2 * lists.length + MULTI_SONG.length : 0;
  const out = new Uint8Array(at - CODE_TOP + patchSize);
  out.set(image.subarray(CODE_TOP, start));
  for (const section of all) out.set(image.subarray(section.source, section.source + section.length), places.get(section)! - CODE_TOP);
  const relocated = (address: number): number => {
    const found = all.find((s) => (startsOnly ? address === s.source : address >= s.source && address < s.source + s.length));
    return found ? places.get(found)! + address - found.source : address;
  };
  const put = (offset: number, value: number): void => { out[offset] = value & 255; out[offset + 1] = (value >> 8) & 255; };
  const pointerAt = (source: number): number => places.get(sections.find((s) => s.source === source)!)! - CODE_TOP;
  for (let t = 0; t < music.tracks; t++) {
    const address = places.get(lists[t]!)! + delta;
    out[pointerAt(music.orderListPointersLow) + t] = address & 255;
    out[pointerAt(music.orderListPointersHigh) + t] = (address >> 8) & 255;
  }
  blocks.forEach((block, n) => {
    const address = places.get(block)! + delta;
    out[pointerAt(music.sequencePointersLow) + n] = address & 255;
    out[pointerAt(music.sequencePointersHigh) + n] = (address >> 8) & 255;
  });

  const code = image.subarray(CODE_TOP, CODE_TOP + layout.codeSize);
  for (const { at: offset, kind } of operands(code)) {
    if (kind === "zeroPage") out[offset] = (code[offset]! - layout.zeroPage + zeroPage) & 255;
    if (kind !== "absolute") continue;
    const value = code[offset]! | (code[offset + 1]! << 8);
    put(offset, isIo(value) ? relocated(value) : relocated(value) + delta);
  }

  if (songs > 1) {
    const table = at - CODE_TOP;
    lists.forEach((list, i) => {
      const address = places.get(list)! + delta;
      out[table + i] = address & 255;
      out[table + lists.length + i] = (address >> 8) & 255;
    });
    const patch = table + 2 * lists.length;
    out.set(MULTI_SONG.map((v) => Math.max(0, v)), patch);
    for (const offset of [1, 5, 28]) out[patch + offset] = zeroPage;
    put(patch + 10, at + delta);
    put(patch + 16, at + lists.length + delta);
    put(patch + 13, places.get(sections.find((s) => s.source === music.orderListPointersLow)!)! + delta);
    put(patch + 19, places.get(sections.find((s) => s.source === music.orderListPointersHigh)!)! + delta);
    put(patch + 30, out[1]! | (out[2]! << 8));
    put(1, CODE_TOP + patch + delta);
  }
  return out;
}

/**
 * The work of the comparison is bounded by emulated amounts, not by time: player calls, songs, and cycles of an init
 * routine. The same file gives the same result on every machine.
 */
const COMPARED_CALLS = 1500, COMPARED_SONGS = 8, INIT_CYCLES = 2_000_000;

/**
 * The first song whose writes to the SID differ between the tune and the .sf2 song in the same driver, or undefined. The
 * packer drops the rows behind the last used one of each table, and a song that plays such a row reads other data then.
 */
function differingSong(image: PackedImage, sf2: Uint8Array, layout: DriverLayout, songs: number): number | undefined {
  const song = parseSf2(sf2), m = layout.music;
  const clock = image.sid?.clock === "NTSC" ? "NTSC" : "PAL";
  const run = (memory: Array<{ address: number; data: Uint8Array }>, initAddress: number, playAddress: number, a: number) => captureExecution({
    memory, initAddress, playAddress, a, x: 0, y: 0, clock, cyclesPerCall: FRAME_CYCLES[clock], sidAddresses: [0xd400], bankRegister: 0x35,
  }, { maxCalls: COMPARED_CALLS, initBudget: INIT_CYCLES });
  for (let s = 0; s < Math.min(songs, COMPARED_SONGS); s++) {
    // The editor selects a song by the order list pointers.
    const memory = song.image.slice();
    for (let t = 0; t < m.tracks; t++) {
      const address = m.orderList1 + (s * m.tracks + t) * m.orderListSize;
      memory[m.orderPointersLow + t] = address & 255;
      memory[m.orderPointersHigh + t] = address >> 8;
    }
    const editor = run([{ address: 0, data: memory }], song.common.init, song.common.update, s);
    const tune = run([{ address: image.load, data: image.data }], image.load, (image.load + song.common.update - CODE_TOP) & 0xffff, s);
    if (editor.failure || tune.failure || editor.value.length !== tune.value.length || !editor.value.every((v, i) => v === tune.value[i] && editor.register[i] === tune.register[i])) return s + 1;
  }
  return undefined;
}

function decode(image: PackedImage, layout: DriverLayout): PackedSong {
  if (image.sid && image.sid.init !== image.load) throw new PackedError("the file is not entered at the driver");
  const code = image.data.subarray(0, layout.codeSize);
  const zeroPages = operands(code).filter((o) => o.kind === "zeroPage").map((o) => code[o.at]!);
  const zeroPage = zeroPages.length ? Math.min(...zeroPages) : layout.zeroPage;
  const { sf2, songs, sequences } = unpackSong(image, layout);
  const difference = (startsOnly: boolean): number => {
    const packed = packSf2(sf2, layout, image.load, zeroPage, songs, startsOnly);
    return packed.length !== image.data.length ? Math.min(packed.length, image.data.length) : packed.findIndex((v, i) => v !== image.data[i]);
  };
  const differs = difference(false);
  const early = differs >= 0 && difference(true) < 0;
  if (differs >= 0 && !early) throw new PackedError(`packing the decoded song again differs at $${((image.load + differs) & 0xffff).toString(16).toUpperCase().padStart(4, "0")}`);
  if (image.sid) {
    const update = (image.load + layout.common[2]! - CODE_TOP) & 0xffff;
    if (image.sid.play !== update) throw new PackedError("the file does not call the driver to play it, so it can be played differently from the song");
    // The KERNAL's timer runs 60 times a second, which is once per frame on NTSC only.
    if (image.sid.clock !== "NTSC" && image.sid.cia.some(Boolean)) throw new PackedError("the PSID header calls the player from the CIA timer, not once per PAL frame");
  }
  const notes: PackedNote[] = [{ severity: "info", code: "unpack.names", message: "A packed tune holds no names of instruments, songs or table rows, and no editor settings." }];
  if (early) notes.push({ severity: "approx", code: "unpack.early-packer", message: "The tune was packed by the first packer of SID Factory II, which left addresses inside a table unmoved; the tune can play differently from the .sf2 song." });
  // The compared drivers drive one SID.
  const differing = layout.music.tracks === 3 && !early ? differingSong(image, sf2, layout, songs) : undefined;
  if (differing !== undefined) notes.push({ severity: "approx", code: "unpack.plays-differently", message: `Song ${differing} of the .sf2 file writes other values to the SID than the tune within ${COMPARED_CALLS} player calls; the packer drops table rows that such a tune reads.` });
  const startSong = image.sid?.startSong ?? 1;
  if (startSong > 1) notes.push({ severity: "approx", code: "unpack.start-song", message: `The tune starts with song ${startSong}; song 1 is read.` });
  return {
    bytes: sf2,
    player: `SID Factory II driver ${versionText(layout.version)}`,
    notes,
    // The clock selects the frame rate of the import. The other settings are GoatTracker's and are not used.
    settings: { speed: 1, hardRestartAdsr: 0, pitches: { first: 0, values: [] }, alternative: false, buffered: false, ...(image.sid ? { clock: image.sid.clock, model: image.sid.model } : {}) },
    facts: { driver: versionText(layout.version), tracks: layout.music.tracks, songs, sequences },
  };
}

/** The decoder for the driver builds that `builds` returns. */
export const sidFactoryFormat = (builds: () => readonly DriverLayout[]): PackedFormat<DriverLayout> => ({
  id: "sidfactory2", name: "SID Factory II", target: "sf2", recognise: (image) => recognise(image, builds()), decode,
});

export const SID_FACTORY_PACKED = sidFactoryFormat(driverLayouts);
