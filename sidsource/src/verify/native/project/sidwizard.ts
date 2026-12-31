// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner

/**
 * Elements of a SID-Wizard module, from the layout in `SWM-spec.src`, the depacker (`packdepack.inc`) and the order list
 * and pattern values of the user manual. A file is a two-byte load address, a 64-byte header, the sequences, the packed
 * patterns, the instruments, the chords, the tempo programs and two tempo bytes per subtune. Like the depacker, the
 * reader takes the areas behind the sequences from the end of the file. This is not the SIDSource parser.
 */

import { elementNumber, INTRO_ROWS, PROBE_ROWS } from "./harness.js";
import { ByteMap, ProjectBuilder, ProjectReadError, broken, hex, notesBeforeInstrument, refList, type Neutral, type Project } from "./model.js";

const HEADER = 2, DATA = 66;

export function readSidWizardProject(bytes: Uint8Array): Project {
  const map = new ByteMap(bytes);
  const magic = String.fromCharCode(...bytes.subarray(HEADER, HEADER + 4));
  if (magic !== "SWM1" && magic !== "SWMS") throw new ProjectReadError("no-adapter", "not a SID-Wizard module for one or two SIDs");
  if (bytes.length < DATA) broken();
  const header = map.at(HEADER, 64);
  map.pad(0, HEADER);
  const h = (n: number) => header[n]!;
  const project = new ProjectBuilder();
  const sids = magic === "SWMS" ? 2 : 1;
  const channels = 3 * sids;
  const sequenceCount = h(12), patternCount = h(13), instrumentCount = h(14), chordBytes = h(15), tempoBytes = h(16);
  const subtunes = sequenceCount === 0 ? 1 : Math.floor((sequenceCount - 1) / channels) + 1;

  const info = header.subarray(24, 64);
  const credit = String.fromCharCode(...info).replace(/[\0 ]+$/, "");
  const colon = credit.indexOf(":");
  const author = colon < 0 ? "" : credit.slice(0, colon).trim(), title = credit.slice(colon + 1).trim();
  // One field, "AUTHOR:TITLE".
  project.add("author", "text", author, { root: true });
  project.add("title", "text", title, { raw: hex(info), root: true });
  // Frame speed, editor highlight and switches, default pattern length, driver type and tuning. Offsets 17 and 18 are
  // obsolete and 21 to 23 are free; offset 22 is the address of the second SID in a stereo module.
  project.add("frame speed", "setting", h(4), { root: true });
  project.add("editor settings", "setting", [...header.subarray(5, 12)], { root: true });
  project.add("player settings", "setting", [h(19), h(20)], { root: true });
  map.pad(HEADER + 17, 2);
  map.pad(HEADER + 21, 3);
  project.add("SID count", "sids", sids === 2 ? [sids, h(22)] : sids, { root: true });
  if (sids === 2) map.at(HEADER + 22, 1);
  else map.pad(HEADER + 22, 1);
  project.add("subtune count", "subtunes", subtunes, { root: true });

  // From the end.
  const temposAt = bytes.length - 2 * subtunes;
  const chordsAt = temposAt - tempoBytes - chordBytes;
  if (chordsAt < DATA) broken();
  for (let s = 0; s < subtunes; s++) project.add(`subtune tempo ${s + 1}`, "tempo", [...map.at(temposAt + 2 * s, 2)], { root: true });
  project.add("tempo programs", "tempo", [...map.at(chordsAt + chordBytes, tempoBytes)], { root: true });

  // Chords are numbered from 1 and end with $7E or $7F.
  const chords = map.at(chordsAt, chordBytes);
  let chordCount = 0;
  for (let at = 0, first = 0; at < chords.length; at++) {
    if (chords[at] !== 0x7e && chords[at] !== 0x7f && at !== chords.length - 1) continue;
    project.add(`chord ${++chordCount}`, "chord", [...chords.subarray(first, at + 1)]);
    first = at + 1;
  }
  const chord = (refs: ReturnType<typeof refList>, n: number): number | "@" => (n >= 1 && n <= chordCount ? refs.ref(`chord ${n}`) : n);

  // Each instrument is followed by its length byte and its name. The wave, pulse and filter programs are inside it.
  const names: Neutral["instruments"] = [];
  let end = chordsAt;
  const instruments: { start: number; length: number }[] = [];
  for (let i = 0; i < instrumentCount; i++) {
    const length = bytes[end - 9] ?? broken();
    const start = end - 9 - length;
    if (!(start >= DATA) || length < 16) broken();
    instruments.unshift({ start, length });
    end = start;
  }
  for (const [i, { start, length }] of instruments.entries()) {
    const data = map.at(start, length);
    map.at(start + length, 1);
    const nameBytes = map.at(start + length + 1, 8);
    const name = String.fromCharCode(...nameBytes).replace(/[\0 ]+$/, "");
    const refs = refList();
    const value: unknown[] = [...data];
    value[8] = chord(refs, data[8]!);
    project.add(`instrument ${i + 1}`, "instrument", [...value, name], { refs: refs.refs, raw: hex(nameBytes) });
    names.push({ id: `instrument ${i + 1}`, name });
  }

  // Sequences: $FE ends, $FF is followed by the loop position; a length byte follows each sequence.
  const sequences: Uint8Array[] = [];
  let at = DATA;
  for (let s = 0; s < sequenceCount; s++) {
    const first = at;
    while (at < end && bytes[at] !== 0xfe && bytes[at] !== 0xff) at++;
    const length = at + (bytes[at] === 0xff ? 2 : 1) - first;
    if (at >= end || bytes[first + length] !== length) broken("a sequence does not have the length that follows it");
    sequences.push(map.at(first, length));
    map.at(first + length, 1);
    at = first + length + 1;
  }
  const patternsAt = at;

  // A packed pattern is followed by its unpacked size plus one and its row count. $70 to $77 after a zero byte or after
  // another such byte stands for 2 to 9 zero bytes, of which the zero before it was the first. The depacker reads backwards.
  const packed: { start: number; data: number[]; size: number }[] = [];
  for (let p = patternCount - 1; p >= 0; p--) {
    if (end - 2 < patternsAt) broken("fewer patterns than the header announces");
    const rowCount = bytes[end - 1]!, size = bytes[end - 2]! - 1;
    let from = end - 2;
    const data: number[] = [];
    while (data.length < size) {
      if (--from < patternsAt) broken("a pattern is longer than the space in front of it");
      const v = bytes[from]!;
      const before = from > patternsAt ? bytes[from - 1]! : -1;
      if (v >= 0x70 && v <= 0x77 && (before === 0 || (before >= 0x70 && before <= 0x77))) {
        for (let n = 0; n < v - 0x6e; n++) data.unshift(0);
      } else data.unshift(v);
    }
    if (data.length !== size) broken("a pattern does not have the size that follows it");
    map.at(from, end - from);
    packed.unshift({ start: from, data, size: rowCount });
    end = from;
  }

  const firstColumn = new Map<string, "note" | "instrument">();
  for (const [p, pattern] of packed.entries()) {
    const { data } = pattern;
    const refs = refList();
    const rows: unknown[] = [];
    const pitches: number[] = [];
    let i = 0;
    const next = (): number => (i < data.length ? data[i++]! : broken("a pattern row is cut off"));
    while (i < data.length) {
      const first = next();
      const note = first & 0x7f;
      if (note >= 1 && note <= 0x5f) pitches.push(note - 1);
      const row: unknown[] = [note];
      const instrument = first & 0x80 ? data[i]! & 0x7f : 0;
      const holds = instrument >= 1 && instrument <= 0x3e ? "instrument" : note >= 1 && note <= 0x5f ? "note" : undefined;
      if (holds && !firstColumn.has(`pattern ${p + 1}`)) firstColumn.set(`pattern ${p + 1}`, holds);
      if (first & 0x80) {
        const second = next();
        const value = second & 0x7f;
        if (value >= 1 && value <= 0x3e) row.push(value <= instrumentCount ? refs.ref(`instrument ${value}`) : value);
        else if (value >= 0x70) row.push(["chord", chord(refs, value - 0x70)]);
        else row.push(value);
        if (second & 0x80) {
          const fx = next();
          if (fx < 0x20) {
            const parameter = next();
            row.push(fx, fx === 0x07 ? chord(refs, parameter) : parameter);
          } else row.push(fx >= 0x70 && fx <= 0x7f ? ["chord", chord(refs, fx - 0x70)] : fx);
        }
      }
      // A flag bit without a value in the column behind it means the same as no column.
      while (row.length > 1 && row[row.length - 1] === 0) row.pop();
      rows.push(row);
    }
    project.add(`pattern ${p + 1}`, "pattern", [pattern.size, rows], { refs: refs.refs, raw: hex(bytes.subarray(pattern.start, pattern.start + data.length)), pitches });
  }

  const neutralChannels = sequences.map((sequence, s) => {
    const subtune = Math.floor(s / channels), voice = s % channels;
    const id = `order list ${subtune + 1}.${voice + 1}`;
    const refs = refList();
    const value: unknown[] = [];
    const order: { pattern: string; transpose: number }[] = [];
    const entryAt: number[] = [];
    let transpose = 0, loop: number | undefined;
    for (let j = 0; j < sequence.length; j++) {
      const v = sequence[j]!;
      entryAt[j] = order.length;
      if (v === 0xff) {
        value.push(v, sequence[j + 1]);
        loop = entryAt[sequence[j + 1] ?? 0];
        break;
      }
      if (v >= 1 && v < 0x80) {
        const pattern = `pattern ${v}`;
        value.push(v <= patternCount ? refs.ref(pattern) : v);
        order.push({ pattern, transpose });
      } else {
        if (v >= 0x80 && v < 0xa0) transpose = v - 0x90;
        value.push(v);
      }
    }
    project.add(id, "orderlist", value, { refs: refs.refs, root: true });
    return project.channel(subtune + 1, voice + 1, id, order, loop);
  });

  // A note before the first instrument column plays from the pointer of instrument 0, which the player reads next to the
  // data of instrument 1.
  if (notesBeforeInstrument(neutralChannels.map((c) => c.order.map((e) => e.pattern)), firstColumn)) project.number("instrument 1");

  // A probe copy (V15) has one subtune; the song's patterns, instruments, chords and tempos stay.
  const patternsEnd = instruments[0]?.start ?? chordsAt;
  const probe = (id: string): Uint8Array | undefined => {
    const [kind, number] = elementNumber(id);
    let pattern: number | undefined, instrument = 1, chordNumber = 0;
    if (kind === "pattern") pattern = number;
    else if (kind === "instrument") instrument = number;
    else if (kind === "chord") chordNumber = number;
    else return undefined;
    // From $80 an order list value is not a pattern.
    if (patternCount + 3 > 0x7f || instrument > instrumentCount) return undefined;
    const block = (data: number[], count: number = PROBE_ROWS.length) => [...data, data.length + 1, count];
    const played = block(PROBE_ROWS.flatMap((row) => {
      if (row === undefined) return [0];
      if (row === "off") return [0x7e];
      // Note bytes count from 1; big effect $07 selects a chord.
      return chordNumber ? [0x80 | (row + 1), 0x80 | instrument, 0x07, chordNumber] : [0x80 | (row + 1), instrument];
    }));
    // The silent voices loop one row, so that the state of the copy recurs soon.
    const silent = block([0], 1);
    const intro = block(INTRO_ROWS.flatMap((row) => (row === undefined ? [0] : [0x80 | ((row as number) + 1), 1])), INTRO_ROWS.length);
    const head = Uint8Array.from(bytes.subarray(0, DATA));
    head[HEADER + 12] = channels;
    head[HEADER + 13] = patternCount + 3;
    const first = pattern === undefined ? [patternCount + 1] : [patternCount + 3, pattern];
    const order = Array.from({ length: channels }, (_, v) => {
      const list = [...(v === 0 ? first : [patternCount + 2]), 0xff, 0];
      return [...list, list.length];
    });
    return Uint8Array.from([
      ...head, ...order.flat(), ...bytes.subarray(patternsAt, patternsEnd), ...played, ...silent, ...intro,
      ...bytes.subarray(patternsEnd, temposAt), ...bytes.subarray(temposAt, temposAt + 2),
    ]);
  };

  return project.finish("sidwizard", {
    title, author, subtunes, sids, instruments: names, patterns: patternCount, channels: neutralChannels,
  }, map, probe);
}
