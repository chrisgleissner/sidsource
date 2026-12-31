// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.

// PSID / RSID (v1-v5) reader and writer.
// Source of truth: HVSC DOCUMENTS/SID_file_format.txt. Depends only on Node builtins.
//
// Speed bits: PSID v2 and v2NG share version 2 (spec lines 211-224), so a v2 file without the
// PlaySID flag is ambiguous; songSpeed() clamps songs above 32 to bit 31 for such files.
//
// Error / warning policy
// ----------------------
// The spec uses MUST for the RSID constraints, the valid ranges of version, dataOffset,
// songs and startSong, and for the data having to fit in the 64K address space. Violations
// of these throw SidFileError.
// The spec uses "should" / "invalid means no extra SID" for reserved flag bits, relocation
// range overlaps, SID address fields that are invalid or set for a too-old version, and
// unused header fields. These are reported in `warnings` (format "<code>: <message>") and
// parsing continues. writeSidFile is strict by default and treats these warnings as errors
// too (pass { strict: false } to emit such a header anyway).
// A pageLength that is non-zero while startPage is 0 or 0xFF, or a relocation range that
// runs past page $FF, is an error (spec: "must be set to 0").

import { createHash } from "node:crypto";
import { SID_PAN_LAYOUTS, SID_PAN_MODES, SID_V5_MAX_SIDS, sidV5Addresses, type SidPanLayout, type SidPanMode } from "./sidV5.js";

export type SidErrorCode =
  | "truncated"
  | "bad_magic"
  | "bad_version"
  | "bad_data_offset"
  | "bad_song_count"
  | "bad_start_song"
  | "rsid_constraint"
  | "bad_sid_address"
  | "bad_reloc"
  | "bad_field"
  | "bad_string"
  | "too_large"
  | "load_overlap";

export class SidFileError extends Error {
  readonly code: SidErrorCode;
  constructor(code: SidErrorCode, message: string) {
    super(message);
    this.name = "SidFileError";
    this.code = code;
  }
}

export type Clock = "unknown" | "PAL" | "NTSC" | "PAL+NTSC";
export type SidFileModel = "unknown" | "6581" | "8580" | "6581+8580";
export type SongSpeed = "VBI" | "CIA";

/** The fields that only version 5 has. */
export interface SidV5Header {
  /** Number of SIDs, 1 to 15. */
  count: number;
  /** Address layout 0 to 6. */
  addressLayout: number;
  /** Address of the second SID when it is not the layout's own start. */
  start?: number;
  panLayout: SidPanLayout;
  panMode: SidPanMode;
  /** The tune needs the FM chip of an SFX Sound Expander or FM-YAM at $DF00. */
  fmOpl: boolean;
  /** Length of every song in milliseconds, when the file holds them. */
  songLengthsMs?: number[];
}

export interface SidFileInput {
  magic: "PSID" | "RSID";
  version: 1 | 2 | 3 | 4 | 5;
  /** Effective load address. */
  loadAddress: number;
  /** Header load address; 0 (default) means the payload is stored with a 2-byte load address prefix. */
  headerLoadAddress?: number;
  initAddress: number;
  playAddress: number;
  songs: number;
  startSong: number;
  speed: number;
  name: string;
  author: string;
  released: string;
  musPlayer?: boolean;
  /** PSID: PlaySID specific. */
  psidSpecific?: boolean;
  /** RSID: C64 BASIC flag (same flag bit as psidSpecific). */
  basic?: boolean;
  clock?: Clock;
  /** Models of the first three SIDs. Version 5 has one model for all, which is the first of these. */
  sidModels?: readonly [SidFileModel, SidFileModel, SidFileModel];
  startPage?: number;
  pageLength?: number;
  secondSidAddress?: number;
  thirdSidAddress?: number;
  /** Version 5 only; the SID addresses follow from it. */
  v5?: SidV5Header;
  /** C64 data without the 2-byte load address prefix. */
  payload: Uint8Array;
}

export interface SidFile extends Required<Omit<SidFileInput, "payload" | "secondSidAddress" | "thirdSidAddress" | "v5">> {
  dataOffset: number;
  payload: Uint8Array;
  secondSidAddress: number | undefined;
  thirdSidAddress: number | undefined;
  /** The address of every SID, the first at $D400. */
  sidAddresses: number[];
  v5?: SidV5Header;
  warnings: string[];
}

export interface ParseOptions {
  maxBytes?: number;
}
export interface WriteOptions {
  /** Treat warnings as errors (default true). */
  strict?: boolean;
}

export const DEFAULT_MAX_BYTES = 0x10000 + 0x7c + 2;
const HEADER_V1 = 0x76;
const HEADER_V2 = 0x7c;

const CLOCKS: Clock[] = ["unknown", "PAL", "NTSC", "PAL+NTSC"];
const MODELS: SidFileModel[] = ["unknown", "6581", "8580", "6581+8580"];

// ---- Windows-1252 ----------------------------------------------------------------------
const CP1252_HIGH = [
  0x20ac, 0x81, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0x8d, 0x017d, 0x8f,
  0x90, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x9d, 0x017e, 0x0178,
]; // undefined bytes (81 8D 8F 90 9D) map to the same C1 code point so they round-trip
const CP1252_REVERSE = new Map<number, number>(CP1252_HIGH.map((cp, i) => [cp, 0x80 + i]));

function decodeString(bytes: Uint8Array): { text: string; garbageAfterNul: boolean } {
  let end = bytes.indexOf(0);
  let garbage = false;
  if (end < 0) end = bytes.length;
  else garbage = bytes.subarray(end).some((b) => b !== 0);
  let s = "";
  for (let i = 0; i < end; i++) {
    const b = bytes[i];
    s += String.fromCharCode(b >= 0x80 && b <= 0x9f ? CP1252_HIGH[b - 0x80] : b);
  }
  return { text: s, garbageAfterNul: garbage };
}

function encodeString(text: string, field: string, limit = 32): Uint8Array {
  const out: number[] = [];
  for (const ch of text) {
    const cp = ch.codePointAt(0) as number;
    let b: number | undefined;
    if (cp === 0) b = undefined;
    else if (cp < 0x80 || (cp >= 0xa0 && cp <= 0xff)) b = cp;
    else b = CP1252_REVERSE.get(cp);
    if (b === undefined) {
      throw new SidFileError("bad_string", `${field}: character U+${cp.toString(16).toUpperCase().padStart(4, "0")} cannot be encoded in Windows-1252`);
    }
    out.push(b);
  }
  if (out.length > limit) throw new SidFileError("bad_string", `${field}: ${out.length} bytes exceed the ${limit} byte limit`);
  return Uint8Array.from(out);
}

const TEXT_OFFSET = 0x16;
const TEXT_BYTES = 96;

/**
 * The 96 text bytes of a version 5 header: the fixed 32 byte fields when every text fits, else three packed texts.
 * Players of version 5 read both.
 */
export function encodeSidV5Texts(name: string, author: string, released: string): Uint8Array {
  const texts = [encodeString(name, "name", TEXT_BYTES), encodeString(author, "author", TEXT_BYTES), encodeString(released, "released", TEXT_BYTES)];
  const out = new Uint8Array(TEXT_BYTES);
  if (texts.every((text) => text.length <= 32)) {
    texts.forEach((text, i) => out.set(text, 32 * i));
    return out;
  }
  if (texts.some((text) => text.length === 0)) throw new SidFileError("bad_string", "a text of more than 32 bytes needs a name, an author and a release text");
  const length = texts[0]!.length + texts[1]!.length + texts[2]!.length + 2;
  if (length > TEXT_BYTES) throw new SidFileError("bad_string", `name, author and released need ${length} bytes together, more than the ${TEXT_BYTES} of the header`);
  out.set(texts[0]!, 0);
  out.set(texts[1]!, texts[0]!.length + 1);
  out.set(texts[2]!, texts[0]!.length + texts[1]!.length + 2);
  return out;
}

/** The three packed texts of a version 5 header, or undefined when the area holds the fixed fields. */
function packedTexts(area: Uint8Array): Uint8Array[] | undefined {
  const texts: Uint8Array[] = [];
  let at = 0;
  while (at < area.length && texts.length < 3) {
    const nul = area.indexOf(0, at);
    if (nul === at || (nul < 0 && texts.length < 2)) return undefined;
    const end = nul < 0 ? area.length : nul;
    texts.push(area.subarray(at, end));
    for (at = end; at < area.length && area[at] === 0;) at++;
  }
  return texts.length === 3 && at === area.length ? texts : undefined;
}

/** The 32 byte header string field as text (Windows-1252, up to the first zero byte). */
export const decodeSidHeaderString = (bytes: Uint8Array): string => decodeString(bytes).text;
/** Text as a header string field of 1 to 32 bytes, without the zero padding. Throws SidFileError for unencodable text. */
export const encodeSidHeaderString = (text: string, field: string): Uint8Array => encodeString(text, field);

// ---- helpers ---------------------------------------------------------------------------
export function isValidSidAddressByte(b: number): boolean {
  return b % 2 === 0 && ((b >= 0x42 && b <= 0x7f) || (b >= 0xe0 && b <= 0xfe));
}
const sidByteToAddress = (b: number): number => 0xd000 + b * 16;

interface Issue {
  level: "error" | "warning";
  code: SidErrorCode;
  message: string;
}

const hex = (n: number, w = 4): string => "$" + n.toString(16).toUpperCase().padStart(w, "0");
const isInt = (n: unknown, max: number): boolean => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= max;

type Fields = Omit<SidFile, "warnings" | "dataOffset" | "sidAddresses">;

/** Rules shared by parse and write. Returns every issue; callers decide what to throw. */
function validate(f: Fields): Issue[] {
  const out: Issue[] = [];
  const err = (code: SidErrorCode, message: string): void => void out.push({ level: "error", code, message });
  const warn = (code: SidErrorCode, message: string): void => void out.push({ level: "warning", code, message });
  const rsid = f.magic === "RSID";

  if (f.magic !== "PSID" && f.magic !== "RSID") err("bad_magic", "magic must be PSID or RSID");
  if (![1, 2, 3, 4, 5].includes(f.version)) err("bad_version", `version ${f.version} is not 1-5`);
  else if (rsid && f.version < 2) err("bad_version", "RSID requires version 2 or later");
  if ((f.version === 5) !== (f.v5 !== undefined)) err("bad_field", "the version 5 fields go with version 5");

  for (const [name, v, max] of [
    ["loadAddress", f.loadAddress, 0xffff],
    ["headerLoadAddress", f.headerLoadAddress, 0xffff],
    ["initAddress", f.initAddress, 0xffff],
    ["playAddress", f.playAddress, 0xffff],
    ["speed", f.speed, 0xffffffff],
    ["startPage", f.startPage, 0xff],
    ["pageLength", f.pageLength, 0xff],
  ] as const) {
    if (!isInt(v, max)) err("bad_field", `${name} must be an integer 0..${max}`);
  }
  if (f.headerLoadAddress !== 0 && f.headerLoadAddress !== f.loadAddress) {
    err("bad_field", "headerLoadAddress must be 0 or equal to loadAddress");
  }
  if (!isInt(f.songs, 256) || f.songs < 1) err("bad_song_count", `songs ${f.songs} is not 1..256`);
  else if (!isInt(f.startSong, 256) || f.startSong < 1 || f.startSong > f.songs) {
    err("bad_start_song", `startSong ${f.startSong} is not 1..${f.songs}`);
  }
  if (out.some((i) => i.level === "error" && i.code === "bad_field")) return out;

  const loadEnd = f.loadAddress + f.payload.length;
  if (loadEnd > 0x10000) err("too_large", `data ${hex(f.loadAddress)}+${f.payload.length} bytes exceeds 64K`);

  if (rsid) {
    const c = (m: string): void => err("rsid_constraint", m);
    if (f.headerLoadAddress !== 0) c("RSID headerLoadAddress must be 0");
    if (f.playAddress !== 0) c("RSID playAddress must be 0");
    if (f.speed !== 0) c("RSID speed must be 0");
    if (f.loadAddress < 0x07e8) c(`RSID load address ${hex(f.loadAddress)} is below $07E8`);
    if (f.basic) {
      if (f.initAddress !== 0) c("RSID initAddress must be 0 when the BASIC flag is set");
    } else {
      const init = f.initAddress === 0 ? f.loadAddress : f.initAddress;
      const okRange = (init >= 0x07e8 && init <= 0x9fff) || (init >= 0xc000 && init <= 0xcfff);
      if (!okRange) c(`RSID initAddress ${hex(init)} must be $07E8-$9FFF or $C000-$CFFF`);
      else if (init < f.loadAddress || init >= loadEnd) c(`RSID initAddress ${hex(init)} lies outside the load image`);
    }
  }

  // Relocation range.
  if (f.startPage === 0 || f.startPage === 0xff) {
    if (f.pageLength !== 0) err("bad_reloc", "pageLength must be 0 when startPage is 0 or 0xFF");
  } else if (f.startPage + f.pageLength > 0x100) {
    err("bad_reloc", "relocation range runs past page $FF");
  } else if (f.pageLength > 0) {
    const rs = f.startPage * 256;
    const re = (f.startPage + f.pageLength) * 256 - 1;
    if (f.payload.length > 0 && rs < loadEnd && re >= f.loadAddress) {
      warn("load_overlap", `relocation range ${hex(rs)}-${hex(re)} overlaps the load image ${hex(f.loadAddress)}-${hex(loadEnd - 1)}`);
    }
    if (rsid && (rs <= 0x03ff || (re >= 0xa000 && rs <= 0xbfff) || re >= 0xd000)) {
      warn("bad_reloc", `RSID relocation range ${hex(rs)}-${hex(re)} overlaps reserved or ROM memory`);
    }
  }

  if (f.v5) out.push(...validateV5(f.v5, f.songs));

  // SID addresses.
  for (const [name, addr, minVersion] of f.v5 ? [] : [
    ["secondSidAddress", f.secondSidAddress, 3],
    ["thirdSidAddress", f.thirdSidAddress, 4],
  ] as const) {
    if (addr === undefined) continue;
    const b = (addr - 0xd000) / 16;
    if (!Number.isInteger(b) || addr < 0xd000 || !isValidSidAddressByte(b)) {
      err("bad_sid_address", `${name} ${hex(addr)} is not a valid $Dxx0 SID address`);
    } else if (f.version < minVersion) {
      warn("bad_sid_address", `${name} requires version ${minVersion}`);
    }
  }
  if (f.secondSidAddress !== undefined && f.secondSidAddress === f.thirdSidAddress) {
    err("bad_sid_address", "third SID address must differ from the second");
  }

  if (f.version < 2) {
    if (f.musPlayer || f.psidSpecific || f.basic || f.clock !== "unknown" || f.sidModels.some((m) => m !== "unknown")) {
      warn("bad_field", "flags are not defined for version 1");
    }
  }
  if (f.version < 2 && (f.startPage !== 0 || f.pageLength !== 0)) warn("bad_field", "startPage/pageLength are not defined for version 1");
  return out;
}

function validateV5(v5: SidV5Header, songs: number): Issue[] {
  const out: Issue[] = [];
  const err = (code: SidErrorCode, message: string): void => void out.push({ level: "error", code, message });
  if (!isInt(v5.count, SID_V5_MAX_SIDS) || v5.count < 1) err("bad_sid_address", `a version 5 file holds 1 to ${SID_V5_MAX_SIDS} SIDs, not ${v5.count}`);
  else {
    if (v5.start !== undefined && !isValidSidAddressByte((v5.start - 0xd000) / 16)) err("bad_sid_address", `${hex(v5.start)} is not a valid address for the second SID`);
    const addresses = sidV5Addresses(v5.count, v5.addressLayout, v5.start);
    if (!addresses) err("bad_sid_address", `address layout ${v5.addressLayout} does not hold ${v5.count} SIDs`);
    else if (new Set(addresses).size !== addresses.length) err("bad_sid_address", "two SIDs share an address");
    else if (v5.fmOpl && addresses.some((address) => address >= 0xdf00)) err("bad_sid_address", "a SID lies in $DF00-$DFFF, which belongs to the FM chip");
  }
  if (!SID_PAN_LAYOUTS.includes(v5.panLayout) || !SID_PAN_MODES.includes(v5.panMode)) err("bad_field", "unknown stereo placement");
  if (v5.songLengthsMs && (v5.songLengthsMs.length !== songs || v5.songLengthsMs.some((ms) => !isInt(ms, MAX_SONG_MS)))) {
    err("bad_field", `song lengths need one whole number of milliseconds up to 99:59.999 for each of the ${songs} songs`);
  }
  return out;
}

const MAX_SONG_MS = 5_999_999;
const toBcd = (n: number): number => Number.parseInt(String(n), 16);
/** The digits of a BCD number, or undefined when one of them is not 0 to 9. */
const fromBcd = (n: number): number | undefined => (/^[0-9]+$/.test(n.toString(16)) ? Number(n.toString(16)) : undefined);

function songLengthEntry(dv: DataView, offset: number): number | undefined {
  const minutes = fromBcd(dv.getUint8(offset));
  const seconds = fromBcd(dv.getUint8(offset + 1));
  const ms = fromBcd(dv.getUint16(offset + 2));
  if (minutes === undefined || seconds === undefined || ms === undefined || seconds > 59 || ms > 999) return undefined;
  return (minutes * 60 + seconds) * 1000 + ms;
}

function flagsWord(f: Fields): number {
  let w = f.musPlayer ? 1 : 0;
  if (f.psidSpecific || f.basic) w |= 2;
  w |= CLOCKS.indexOf(f.clock) << 2;
  w |= MODELS.indexOf(f.sidModels[0]) << 4;
  if (f.v5) {
    w |= SID_PAN_LAYOUTS.indexOf(f.v5.panLayout) << 6;
    w |= SID_PAN_MODES.indexOf(f.v5.panMode) << 8;
    return w | (f.v5.songLengthsMs ? 0x400 : 0) | (f.v5.fmOpl ? 0x800 : 0);
  }
  w |= MODELS.indexOf(f.sidModels[1]) << 6;
  w |= MODELS.indexOf(f.sidModels[2]) << 8;
  return w;
}

// ---- FM chip ----------------------------------------------------------------------------

/** A SID already lies on the ports of the FM chip ($DF40 and $DF50), so writes there are not for an FM chip. */
export const sidOnFmPorts = (file: Pick<SidFile, "sidAddresses">): boolean => file.sidAddresses.some((address) => address + 0x1f >= 0xdf40 && address <= 0xdf5f);

/**
 * A store with an absolute address to the FM data register $DF50 (STA, STX, STY, and STA indexed) in the C64 data. A hint
 * for a tune that uses the chip without the header flag; a packed or relocating player does not show it.
 */
export function fmStoresInImage(file: Pick<SidFile, "payload">): boolean {
  const data = file.payload;
  for (let i = 0; i + 2 < data.length; i++) {
    if (data[i + 1] === 0x50 && data[i + 2] === 0xdf && [0x8d, 0x8e, 0x8c, 0x9d, 0x99].includes(data[i]!)) return true;
  }
  return false;
}

/** Whether the header or the data shows that the tune uses the FM chip of an SFX Sound Expander or FM-YAM. */
export function fmHint(file: Pick<SidFile, "v5" | "sidAddresses" | "payload">): "flag" | "stores" | undefined {
  if (file.v5?.fmOpl) return "flag";
  return !sidOnFmPorts(file) && fmStoresInImage(file) ? "stores" : undefined;
}

/** Render option for a tune whose data writes to the FM chip and whose header does not ask for it. */
export function unflaggedFmOption(sid: Uint8Array): { forceOpl?: true } {
  try { return fmHint(parseSidFile(sid)) === "stores" ? { forceOpl: true } : {}; } catch { return {}; }
}

// ---- parse -----------------------------------------------------------------------------
export function parseSidFile(bytes: Uint8Array, options: ParseOptions = {}): SidFile {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  if (bytes.length > maxBytes) throw new SidFileError("too_large", `${bytes.length} bytes exceed the limit of ${maxBytes}`);
  if (bytes.length < 6) throw new SidFileError("truncated", "file is shorter than the 6 byte magic and version");
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magicText = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (magicText !== "PSID" && magicText !== "RSID") throw new SidFileError("bad_magic", `bad magic ${JSON.stringify(magicText)}`);
  const magic = magicText;
  const version = dv.getUint16(4);
  if (version < 1 || version > 5) throw new SidFileError("bad_version", `unsupported version ${version}`);
  if (magic === "RSID" && version < 2) throw new SidFileError("bad_version", "RSID requires version 2 or later");
  const headerSize = version === 1 ? HEADER_V1 : HEADER_V2;
  if (bytes.length < headerSize) throw new SidFileError("truncated", `header needs ${headerSize} bytes, file has ${bytes.length}`);
  const dataOffset = dv.getUint16(6);
  if (dataOffset !== headerSize) {
    throw new SidFileError("bad_data_offset", `dataOffset ${hex(dataOffset)} must be ${hex(headerSize)} for version ${version}`);
  }

  const warnings: string[] = [];
  const headerLoadAddress = dv.getUint16(8);
  let data = bytes.subarray(dataOffset);
  let loadAddress = headerLoadAddress;
  if (headerLoadAddress === 0) {
    if (data.length < 2) throw new SidFileError("truncated", "no data bytes for the embedded load address");
    loadAddress = data[0] | (data[1] << 8);
    data = data.subarray(2);
  }
  if (data.length === 0) warnings.push("truncated: payload is empty");

  const area = bytes.subarray(TEXT_OFFSET, TEXT_OFFSET + TEXT_BYTES);
  const strings = ((version === 5 ? packedTexts(area) : undefined) ?? [0, 32, 64].map((o) => area.subarray(o, o + 32))).map(decodeString);
  strings.forEach((s, i) => {
    if (s.garbageAfterNul) warnings.push(`bad_string: ${["name", "author", "released"][i]} has non-zero bytes after its terminator`);
  });

  let flags = 0;
  let startPage = 0;
  let pageLength = 0;
  let secondByte = 0;
  let thirdByte = 0;
  if (version >= 2) {
    flags = dv.getUint16(0x76);
    startPage = bytes[0x78];
    pageLength = bytes[0x79];
    secondByte = bytes[0x7a];
    thirdByte = bytes[0x7b];
  }
  // Lenient parsing: recoverable deviations become warnings and the offending value is ignored.
  // The writer (validate) stays strict and rejects the same inputs.
  let startSong = dv.getUint16(0x10);
  if (startSong === 0) {
    warnings.push("bad_start_song: startSong 0 is treated as 1");
    startSong = 1;
  }
  if (version < 3 && secondByte !== 0) {
    warnings.push(`bad_sid_address: second SID byte ${hex(secondByte, 2)} is ignored in version ${version}`);
    secondByte = 0;
  }
  if (version < 4 && thirdByte !== 0) {
    warnings.push(`bad_sid_address: third SID byte ${hex(thirdByte, 2)} is ignored in version ${version}`);
    thirdByte = 0;
  }
  if (startPage === 0 || startPage === 0xff) {
    if (pageLength !== 0) {
      warnings.push(`bad_reloc: pageLength ${pageLength} with startPage ${hex(startPage, 2)} is ignored`);
      pageLength = 0;
    }
  } else if (startPage + pageLength > 0x100) {
    warnings.push(`bad_reloc: relocation range ${hex(startPage, 2)}+${pageLength} pages runs past page $FF and is ignored`);
    pageLength = 0;
  }
  const reserved = flags & (version === 5 ? 0xf000 : 0xfc00);
  if (reserved) warnings.push(`bad_field: reserved flag bits ${hex(reserved)} are set`);
  let v5: SidV5Header | undefined;
  if (version === 5) {
    const start = thirdByte !== 0 && isValidSidAddressByte(thirdByte) ? sidByteToAddress(thirdByte) : undefined;
    if (thirdByte !== 0 && start === undefined) warnings.push(`bad_sid_address: start byte ${hex(thirdByte, 2)} is invalid and is ignored`);
    v5 = {
      count: Math.max(1, secondByte & 0x0f), addressLayout: secondByte >> 4, ...(start === undefined ? {} : { start }),
      panLayout: SID_PAN_LAYOUTS[(flags >> 6) & 3]!, panMode: SID_PAN_MODES[(flags >> 8) & 3]!, fmOpl: (flags & 0x800) !== 0,
    };
    if (flags & 0x400) {
      const songs = dv.getUint16(0x0e);
      const table = bytes.length - 4 * songs;
      if (table < bytes.length - data.length) throw new SidFileError("truncated", "the file is too short for its table of song lengths");
      data = data.subarray(0, data.length - 4 * songs);
      const lengths = Array.from({ length: songs }, (_, i) => songLengthEntry(dv, table + 4 * i));
      if (lengths.includes(undefined)) warnings.push("bad_field: the table of song lengths is invalid and is ignored");
      else v5.songLengthsMs = lengths as number[];
    }
  }
  const sidAddr = (b: number, name: string): number | undefined => {
    if (b === 0) return undefined;
    if (!isValidSidAddressByte(b)) {
      warnings.push(`bad_sid_address: ${name} byte ${hex(b, 2)} is invalid and is ignored`);
      return undefined;
    }
    return sidByteToAddress(b);
  };

  const file: SidFile = {
    magic,
    version: version as 1 | 2 | 3 | 4 | 5,
    dataOffset,
    loadAddress,
    headerLoadAddress,
    initAddress: dv.getUint16(0x0a),
    playAddress: dv.getUint16(0x0c),
    songs: dv.getUint16(0x0e),
    startSong,
    speed: dv.getUint32(0x12),
    name: strings[0].text,
    author: strings[1].text,
    released: strings[2].text,
    musPlayer: (flags & 1) !== 0,
    psidSpecific: magic === "PSID" && (flags & 2) !== 0,
    basic: magic === "RSID" && (flags & 2) !== 0,
    clock: CLOCKS[(flags >> 2) & 3],
    sidModels: v5
      ? [0, 1, 2].map((i) => (i < v5.count ? MODELS[(flags >> 4) & 3] : "unknown")) as [SidFileModel, SidFileModel, SidFileModel]
      : [MODELS[(flags >> 4) & 3], MODELS[(flags >> 6) & 3], MODELS[(flags >> 8) & 3]],
    startPage,
    pageLength,
    secondSidAddress: v5 ? undefined : sidAddr(secondByte, "secondSidAddress"),
    thirdSidAddress: v5 ? undefined : sidAddr(thirdByte, "thirdSidAddress"),
    sidAddresses: [],
    ...(v5 ? { v5 } : {}),
    payload: data.slice(),
    warnings,
  };
  if (file.secondSidAddress !== undefined && file.secondSidAddress === file.thirdSidAddress) {
    warnings.push("bad_sid_address: third SID address equals the second and is ignored");
    file.thirdSidAddress = undefined;
  }

  for (const issue of validate(file)) {
    if (issue.level === "error") throw new SidFileError(issue.code, issue.message);
    warnings.push(`${issue.code}: ${issue.message}`);
  }
  file.sidAddresses = v5 ? sidV5Addresses(v5.count, v5.addressLayout, v5.start)!
    : [0xd400, file.secondSidAddress, file.thirdSidAddress].filter((address): address is number => address !== undefined);
  if (v5) [, file.secondSidAddress, file.thirdSidAddress] = file.sidAddresses;
  return file;
}

// ---- write -----------------------------------------------------------------------------
export function writeSidFile(input: SidFileInput, options: WriteOptions = {}): Uint8Array {
  const strict = options.strict ?? true;
  const headerLoadAddress = input.headerLoadAddress ?? 0;
  const f: Fields = {
    magic: input.magic,
    version: input.version,
    loadAddress: input.loadAddress,
    headerLoadAddress,
    initAddress: input.initAddress,
    playAddress: input.playAddress,
    songs: input.songs,
    startSong: input.startSong,
    speed: input.speed,
    name: input.name,
    author: input.author,
    released: input.released,
    musPlayer: input.musPlayer ?? false,
    psidSpecific: input.psidSpecific ?? false,
    basic: input.basic ?? false,
    clock: input.clock ?? "unknown",
    sidModels: input.sidModels ?? ["unknown", "unknown", "unknown"],
    startPage: input.startPage ?? 0,
    pageLength: input.pageLength ?? 0,
    secondSidAddress: input.secondSidAddress,
    thirdSidAddress: input.thirdSidAddress,
    ...(input.v5 ? { v5: input.v5 } : {}),
    payload: input.payload,
  };
  if (f.magic === "RSID" && f.psidSpecific) throw new SidFileError("bad_field", "psidSpecific applies to PSID; use basic for RSID");
  if (f.magic === "PSID" && f.basic) throw new SidFileError("bad_field", "basic applies to RSID; use psidSpecific for PSID");
  if (!CLOCKS.includes(f.clock)) throw new SidFileError("bad_field", `unknown clock ${f.clock}`);
  if (f.sidModels.length !== 3 || f.sidModels.some((m) => !MODELS.includes(m))) throw new SidFileError("bad_field", "invalid sidModels");
  for (const issue of validate(f)) {
    if (issue.level === "error" || strict) throw new SidFileError(issue.code, issue.message);
  }

  const headerSize = f.version === 1 ? HEADER_V1 : HEADER_V2;
  const prefix = headerLoadAddress === 0 ? 2 : 0;
  const lengths = f.v5?.songLengthsMs ?? [];
  const out = new Uint8Array(headerSize + prefix + f.payload.length + 4 * lengths.length);
  const dv = new DataView(out.buffer);
  out.set([...f.magic].map((c) => c.charCodeAt(0)), 0);
  dv.setUint16(4, f.version);
  dv.setUint16(6, headerSize);
  dv.setUint16(8, headerLoadAddress);
  dv.setUint16(0x0a, f.initAddress);
  dv.setUint16(0x0c, f.playAddress);
  dv.setUint16(0x0e, f.songs);
  dv.setUint16(0x10, f.startSong);
  dv.setUint32(0x12, f.speed);
  if (f.v5) out.set(encodeSidV5Texts(f.name, f.author, f.released), TEXT_OFFSET);
  else {
    out.set(encodeString(f.name, "name"), 0x16);
    out.set(encodeString(f.author, "author"), 0x36);
    out.set(encodeString(f.released, "released"), 0x56);
  }
  if (f.version >= 2) {
    dv.setUint16(0x76, flagsWord(f));
    out[0x78] = f.startPage;
    out[0x79] = f.pageLength;
    const second = f.v5 ? f.v5.start : f.secondSidAddress;
    const third = f.v5 ? undefined : f.thirdSidAddress;
    const byte = (address: number | undefined): number => (address === undefined ? 0 : (address - 0xd000) / 16);
    out[0x7a] = f.v5 ? (f.v5.count === 1 ? 0 : (f.v5.addressLayout << 4) | f.v5.count) : byte(second);
    out[0x7b] = f.v5 ? (f.v5.count === 1 ? 0 : byte(second)) : byte(third);
  }
  if (prefix) {
    out[headerSize] = f.loadAddress & 0xff;
    out[headerSize + 1] = f.loadAddress >> 8;
  }
  out.set(f.payload, headerSize + prefix);
  lengths.forEach((ms, i) => {
    const at = headerSize + prefix + f.payload.length + 4 * i;
    dv.setUint8(at, toBcd(Math.floor(ms / 60_000)));
    dv.setUint8(at + 1, toBcd(Math.floor(ms / 1000) % 60));
    dv.setUint16(at + 2, toBcd(ms % 1000));
  });
  return out;
}

// ---- helpers: subtunes, speed, MD5 -----------------------------------------------------
/** 1-based song numbers 1..songs. */
export function subtunes(file: Pick<SidFile, "songs">): number[] {
  return Array.from({ length: file.songs }, (_, i) => i + 1);
}

/**
 * Speed of a song. Version 1 files and PSID v2+ files with the PlaySID-specific flag wrap
 * (song 33 uses bit 0). Other v2+ files (including RSID, whose speed must be 0) use bit 31
 * for every song above 32.
 *
 * Spec ambiguity: PSID v2 and v2NG share version number 2 (SID_file_format.txt, lines 211-224).
 * A v2 file without the PlaySID flag may be either, so it cannot be told whether songs above 32
 * wrap (v2) or share bit 31 (v2NG). This function keeps the clamp (bit 31) for such files.
 */
export function songSpeed(
  file: Pick<SidFile, "version" | "magic" | "psidSpecific" | "speed" | "songs">,
  song: number,
): SongSpeed {
  if (!Number.isInteger(song) || song < 1 || song > file.songs) throw new RangeError(`song ${song} is outside 1..${file.songs}`);
  const wrap = file.version === 1 || (file.magic === "PSID" && file.psidSpecific);
  const bit = wrap ? (song - 1) % 32 : Math.min(song - 1, 31);
  return ((file.speed >>> bit) & 1) === 1 ? "CIA" : "VBI";
}

/** Effective init address (0 in the header means the load address). */
export function effectiveInitAddress(file: Pick<SidFile, "initAddress" | "loadAddress">): number {
  return file.initAddress === 0 ? file.loadAddress : file.initAddress;
}

/** Songlengths.md5 key: lower-case hex MD5 of the whole file (new-format Songlengths MD5, full file). */
export function md5ForSonglengths(bytes: Uint8Array): string {
  return createHash("md5").update(bytes).digest("hex");
}
