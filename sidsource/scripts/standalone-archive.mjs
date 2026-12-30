// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.

// The tar.gz and zip code of the standalone archives. It needs no external tool, so the same input gives the same bytes:
// entries are sorted by name, every entry has the same time, and owners are 0.
//
// An entry is { name: "dir/file", data: Buffer, mode: 0o644 | 0o755 }.
import { crc32, deflateRawSync, gunzipSync, gzipSync, inflateRawSync } from "node:zlib";

const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

function tarHeader({ name, data, mode }, mtime) {
  let prefix = "";
  let base = name;
  if (Buffer.byteLength(base) > 100) {
    // ustar stores a long path as prefix + "/" + name.
    let cut = base.indexOf("/");
    while (cut !== -1 && Buffer.byteLength(base.slice(cut + 1)) > 100) cut = base.indexOf("/", cut + 1);
    if (cut === -1 || Buffer.byteLength(base.slice(0, cut)) > 155) throw new Error(`path too long for tar: ${name}`);
    prefix = base.slice(0, cut);
    base = base.slice(cut + 1);
  }
  const header = Buffer.alloc(512);
  const octal = (value, offset, length) => header.write(`${value.toString(8).padStart(length - 1, "0")}\0`, offset, "ascii");
  header.write(base, 0, "utf8");
  octal(mode, 100, 8);
  octal(0, 108, 8);
  octal(0, 116, 8);
  octal(data.length, 124, 12);
  octal(mtime, 136, 12);
  header.fill(" ", 148, 156);
  header.write("0", 156, "ascii");
  header.write("ustar\u000000", 257, "ascii");
  header.write(prefix, 345, "utf8");
  octal(header.reduce((sum, byte) => sum + byte, 0), 148, 7);
  return header;
}

export function writeTarGz(entries, mtime) {
  const blocks = [];
  for (const entry of [...entries].sort(byName)) {
    blocks.push(tarHeader(entry, mtime), entry.data, Buffer.alloc((512 - (entry.data.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(blocks), { level: 9 });
}

/** The regular files of a tar.gz, as written by writeTarGz or by the Node.js release (ustar and pax paths). */
export function readTarGz(bytes) {
  const tar = gunzipSync(bytes);
  const text = (from, length) => tar.toString("utf8", from, from + length).replace(/\0[\s\S]*$/, "");
  const files = new Map();
  let longName;
  for (let at = 0; at + 512 <= tar.length && tar[at] !== 0; ) {
    const size = parseInt(text(at + 124, 12).trim() || "0", 8);
    const type = text(at + 156, 1);
    const data = tar.subarray(at + 512, at + 512 + size);
    if (type === "x") longName = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(data.toString("utf8"))?.[1];
    else if (type === "L") longName = data.toString("utf8").replace(/\0[\s\S]*$/, "");
    else {
      const prefix = text(at + 345, 155);
      const name = longName ?? (prefix ? `${prefix}/${text(at, 100)}` : text(at, 100));
      longName = undefined;
      if (type === "0" || type === "") files.set(name, { data, mode: parseInt(text(at + 100, 8).trim(), 8), mtime: parseInt(text(at + 136, 12).trim(), 8) });
    }
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

export function writeZip(entries, mtime) {
  const d = new Date(mtime * 1000);
  if (!Number.isFinite(d.getTime())) throw new Error(`invalid ZIP timestamp: ${mtime}`);
  const year = Math.max(1980, Math.min(2107, d.getUTCFullYear()));
  const time = (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | (d.getUTCSeconds() >> 1);
  const date = ((year - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate();
  const locals = [];
  const central = [];
  let offset = 0;
  for (const { name, data, mode } of [...entries].sort(byName)) {
    const path = Buffer.from(name, "utf8");
    const packed = deflateRawSync(data, { level: 9 });
    // Version needed, flags (UTF-8 names), method (deflate), time, date, CRC, sizes and name length, shared by both headers.
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0);
    common.writeUInt16LE(0x0800, 2);
    common.writeUInt16LE(8, 4);
    common.writeUInt16LE(time, 6);
    common.writeUInt16LE(date, 8);
    common.writeUInt32LE(crc32(data), 10);
    common.writeUInt32LE(packed.length, 14);
    common.writeUInt32LE(data.length, 18);
    common.writeUInt16LE(path.length, 22);
    locals.push(Buffer.from([0x50, 0x4b, 3, 4]), common, path, packed);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(((0o100000 | mode) << 16) >>> 0, 6);
    tail.writeUInt32LE(offset, 10);
    central.push(Buffer.from([0x50, 0x4b, 1, 2, 20, 3]), common, tail, path);
    offset += 4 + common.length + path.length + packed.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

export function readZip(zip) {
  let end = zip.length - 22;
  while (end >= 0 && zip.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error("not a zip file");
  const files = new Map();
  let at = zip.readUInt32LE(end + 16);
  for (let i = zip.readUInt16LE(end + 10); i > 0; i--) {
    const method = zip.readUInt16LE(at + 10);
    const size = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.toString("utf8", at + 46, at + 46 + nameLength);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const packed = zip.subarray(start, start + size);
    if (!name.endsWith("/")) files.set(name, { data: method === 8 ? inflateRawSync(packed) : packed, mode: (zip.readUInt32LE(at + 38) >>> 16) & 0o777 });
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  return files;
}
