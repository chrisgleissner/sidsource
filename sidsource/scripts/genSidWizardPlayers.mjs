// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// Writes data/sidwizard-player/players.json, the fingerprints by which a tune saved by SID-Maker is recognised.
//
//   node --import tsx/esm scripts/genSidWizardPlayers.mjs 1.6=DIR 1.7=DIR 1.8=DIR 1.9=DIR
//
// DIR is the folder with `exporter.asm` of that SID-Wizard release (1.6 and 1.7: sourceforge.net/projects/sid-wizard;
// 1.8.7 and 1.9.7: the source trees of the releases). The exporter is assembled with 64tass, and for every player that it
// holds, the table stores the code length, the places that a tune's own values go to, and a SHA-256 of the rest. No code
// of SID-Wizard is stored.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fingerprint as sha, normalisedPlayer } from "../src/interchange/packed/sidwizardPlayer.ts";

const PLAYERS = ["normal", "medium", "light", "extra", "bare", "demo"];
const POINTERS = ["subtuneadd", "tempoptadd", "tempotbadd", "chordptadd", "chordtbadd", "insptloadd", "inspthiadd", "ptnptloadd", "ptnpthiadd"];
/** SHA-256 over exporter.asm, settings.cfg, include/player.asm and include/altplayers.inc of the releases the table is made from. */
const PINS = {
  "1.6": "9d9089661e8ba6dc29566c91502281bf8f99532ccd7ba91b8ebb9ef11041a3a0",
  "1.7": "2cd95818244f5c9624564f2713623484e66c809f1536be1788078b9fa2aacb68",
  "1.8": "fa16224b0d875927f891c5f9b55aae2c972935926b5e24d0dcdfcf77164363e0",
  "1.9": "9761d35f1a09291150353b126e4248ae3de723bc974e91ce283965c994cf1f95",
};
/** Bytes of a player that differ in releases without published source, found by comparing tunes: offset and value. */
// The version digit of the player's text is one of them.
const RELEASE_PATCHES = [
  ...[[0, 2621, 10], [1, 2444, 10], [3, 2739, 10], [5, 2192, 7]].map(([type, at, value]) => ({ from: "1.8", version: "1.9", sids: 1, type, bytes: [[31, 0x39], [at, value]] })),
  { from: "1.6", version: "1.5", sids: 1, type: 0, bytes: [[28, 0x35], [762, 45]] },
];


/** 64tass before 1.55 accepted unquoted encoding names; releases up to 1.8 use them. */
function assemble(source, version, sids) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "swplayers-"));
  try {
    fs.cpSync(source, dir, { recursive: true });
    for (const file of fs.readdirSync(dir, { recursive: true })) {
      if (!/\.(asm|inc)$/.test(file)) continue;
      const at = path.join(dir, file);
      fs.writeFileSync(at, fs.readFileSync(at, "latin1").replace(/\.enc screen\b/g, '.enc "screen"').replace(/\.enc none\b/g, '.enc "none"'), "latin1");
    }
    execFileSync("64tass", ["--dump-labels", "-C", "-a", "--cbm-prg", "-Wno-deprecated", "-D", "EMULATOR=0", "-D", "TUI_ONLY=0",
      "-D", "OSCILLOSCOPE_SHOWS_ALL_CHANNELS=0", "-D", `SID_AMOUNT=${sids}`, "-D", "SFX_SUPPORT=0", "-D", "SLOWDOWN_SUPP=0", "-D", "SWP_EXPORT=0",
      "-D", `SWversion='${version}'`, "-I", ".", "-I", "include", "-o", "exporter.prg", "-l", "labels.txt", "exporter.asm"], { cwd: dir, stdio: "ignore" });
    const prg = fs.readFileSync(path.join(dir, "exporter.prg"));
    const memory = new Uint8Array(0x10000);
    memory.set(prg.subarray(2), prg[0] | (prg[1] << 8));
    const labels = new Map();
    for (const line of fs.readFileSync(path.join(dir, "labels.txt"), "utf8").split("\n")) {
      const found = /^\S+:\d+:\d+: (\S+)\s*:?=\s*(.*)$/.exec(line.trim());
      if (found) labels.set(found[1], found[2]);
    }
    return { memory, labels };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function playersOf({ memory, labels }, version, sids) {
  const number = (name) => {
    const text = labels.get(name);
    if (text === undefined) return undefined;
    return text.startsWith("$") ? parseInt(text.slice(1), 16) : Number(text);
  };
  const list = (name) => (labels.get(name)?.match(/\d+/g) ?? []).map(Number);
  const must = (name) => {
    const value = number(name);
    if (value === undefined) throw new Error(`SID-Wizard ${version}: no label ${name}`);
    return value;
  };
  const base = must("PLAYERADDR");
  const zeroPage = new Map(POINTERS.map((name) => [must(name), name]));
  const word = (at) => memory[at] | (memory[at + 1] << 8);
  const players = [];
  for (const [type, name] of PLAYERS.entries()) {
    const player = `${name}Player.player.`;
    const start = number(`altplayers.${player}playercode`) ?? number(`${player}playercode`);
    if (start === undefined) continue;
    const label = (suffix) => must(player + suffix);
    const length = label("player_top") - base;
    const code = memory.slice(start, start + length);
    // The instruction operands that name music data, from the two tables that the exporter's `setplayer` reads.
    const slots = [];
    const instructions = must(`${name}Player.DataPtr`), values = must(`${name}Player.PtrValu`);
    for (let i = 0; word(instructions + 2 * i) !== 0; i++) {
      const pointer = zeroPage.get(memory[values + 2 * i]);
      if (!pointer) throw new Error(`SID-Wizard ${version} ${name}: unknown pointer ${memory[values + 2 * i]}`);
      slots.push([word(instructions + 2 * i) - base + 1, POINTERS.indexOf(pointer), (memory[values + 2 * i + 1] << 24) >> 24]);
    }
    // High bytes that move with the player. The big effect table is relocated apart from the others.
    const reloc = list(`${name}Player.reloctable.list`).map((address) => address + 2 - base);
    for (let at = label("BIGFXTABLE"); at < label("ENDBIGFXTB"); at += 2) reloc.push(at + 1 - base);
    const sidSlots = ["SID2ADDtable", "SID3ADDtable", "SID4ADDtable"].slice(0, sids - 1).map((table) =>
      list(`${name}Player.${table}.list`).map((address) => [address - base, code[address - base] & 0x1f]));
    const header = label("TUNE_HEADER") - base;
    const variables = [header - 2, label("CONST_VAR") - base];
    // Operands that the player writes into its own code: a tune saved after playing holds other values there.
    const modified = new Set();
    for (let i = 0; i + 2 < length; i++) {
      if (![0x8d, 0x8e, 0x8c, 0xee, 0xce, 0x9d, 0x99].includes(code[i])) continue;
      const target = (code[i + 1] | (code[i + 2] << 8)) - base;
      if (target >= 0 && target < length && (target < variables[0] || target >= variables[1])) modified.add(target);
    }
    players.push({
      version, sids, type, name, code, slots, reloc: [...new Set(reloc)].sort((a, b) => a - b), sidSlots, header, variables,
      frameSpeed: label("FRAME_SPD") - base, subtunes: code[label("SUBTUNESUPP") - base] !== 0,
      sidIds: ["SID2ADD_ID", "SID3ADD_ID", "SID4ADD_ID"].slice(0, sids - 1).map((n) => label(n) - base),
      freqHigh: label("FREQTBH") - base + 1, freqLow: label("FREQTBL") - base + 1,
      modified: [...modified].sort((a, b) => a - b),
    });
  }
  return { players, base };
}

const deltas = (values) => values.map((value, i) => (value - (values[i - 1] ?? 0)).toString(36)).join(" ");

function main(args) {
  const sources = args.map((arg) => arg.split("="));
  if (!sources.length || sources.some((s) => s.length !== 2)) throw new Error("usage: genSidWizardPlayers.mjs VERSION=DIR ...");
  const table = { players: [], tunings: {}, cia: [] };
  const seen = new Set();
  for (const [version, source] of sources) {
    const hash = createHash("sha256");
    for (const file of ["exporter.asm", "settings.cfg", "include/player.asm", "include/altplayers.inc"]) hash.update(fs.readFileSync(path.join(source, file)));
    if (hash.digest("hex") !== PINS[version]) throw new Error(`${source} is not the pinned SID-Wizard ${version}`);
    for (let sids = 1; sids <= 3; sids++) {
      let built;
      try { built = assemble(source, version, sids); } catch (error) {
        if (sids === 1) throw error;
        continue;
      }
      const { players } = playersOf(built, version, sids);
      for (const patch of [undefined, ...RELEASE_PATCHES]) {
        for (const original of players) {
          if (patch && !(patch.from === version && patch.sids === sids && patch.type === original.type)) continue;
          const player = patch ? { ...original, version: patch.version, code: Uint8Array.from(original.code) } : original;
          if (patch) for (const [at, value] of patch.bytes) player.code[at] = value;
          const strict = sha(normalisedPlayer(player.code, player, false));
          if (seen.has(strict)) continue;
          seen.add(strict);
          const { code, ...rest } = player;
          table.players.push({
            ...rest, length: code.length, strict, loose: sha(normalisedPlayer(player.code, player, true)), reloc: deltas(player.reloc),
            modified: deltas(player.modified),
          });
        }
      }
      if (sids !== 1) continue;
      const { memory, labels } = built;
      const at = (name) => Number(String(labels.get(name)).replace("$", "0x"));
      const [normal] = players;
      // Frequency tables of the tunings: the player's own is PAL at 440 Hz.
      const tune = (high, low) => sha([...high, ...low]);
      table.tunings[tune(normal.code.subarray(normal.freqHigh, normal.freqHigh + 95), normal.code.subarray(normal.freqLow, normal.freqLow + 95))] = "440";
      for (const [prefix, name] of [["FreqTableNtsc", "ntsc"], ["FreqTableVerdiPal", "verdi"], ["FreqTableJustPal", "just"]]) {
        const high = at(`altplayers.${prefix}Hi`) + 1, low = at(`altplayers.${prefix}Lo`) + 1;
        table.tunings[tune(memory.subarray(high, high + 95), memory.subarray(low, low + 95))] = name;
      }
      // The code in front of the player of a multispeed tune, which sets the timer. Its timer values are the machine's.
      const from = at("CIAINIT"), code = Uint8Array.from(memory.subarray(from, 0x1000));
      const reloc = [];
      // Operands that point into this block or the player move with it.
      for (let i = 0; i < at("CiaFrameHi") - from; i++) if (code[i] === 0x10 || code[i] === 0x0f) reloc.push(i);
      const frames = [at("CiaFrameHi") - from, at("CiaFrameLo") - from];
      for (const start of frames) code.fill(0, start, start + 9);
      for (const i of reloc) code[i] = 0;
      const entry = { length: code.length, hash: sha(code), reloc, frames, play: at("CIAPLAY") - from };
      if (!table.cia.some((c) => c.hash === entry.hash)) table.cia.push(entry);
    }
  }
  const out = new URL("../data/sidwizard-player/players.json", import.meta.url);
  fs.mkdirSync(new URL("./", out), { recursive: true });
  fs.writeFileSync(out, `${JSON.stringify(table)}\n`);
  process.stdout.write(`${table.players.length} players, ${table.cia.length} timer blocks, ${Object.keys(table.tunings).length} frequency tables\n`);
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) main(process.argv.slice(2));
