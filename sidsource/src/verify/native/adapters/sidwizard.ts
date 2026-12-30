// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner

/**
 * Native adapter of SID-Wizard modules. `SIDSOURCE_SIDWIZARD_DIR` names a SID-Wizard source tree. The exporter program
 * (`native/sources/exporter.asm`) is assembled from the pinned sources with 64tass in a temporary directory. Its
 * routines that copy the player variant of the module, prepare the loaded module and point the player at it run in a
 * 6502 interpreter, and the prepared memory is the machine image. The assembler is not pinned; the program that it writes
 * is, for one and for two SIDs.
 *
 * The values below are read from the sources, never from captured output.
 *
 * Call rate (`exporter.asm`, `preparetunedata`, `CIAINIT`, `CIAPLAY`): at frame speed 1 the play routine runs once per
 * video frame. At frame speed n above 1 a CIA timer (`CiaFrameHi`, `CiaFrameLo`) calls n times per frame, and each n-th
 * call is a full player call, the others advance the tables only.
 *
 * Startup (`include/player.asm`, `SPDCNT`, `TICK_0`, `TICK_2`): init zeroes the tick counter. Player call 1 is tick 0 and
 * reads the first row, call 2 is tick 1, and call 3 is tick 2, which starts the note. With a tempo below 3 there is no
 * tick 2 and call 2 starts it. So 2 (or 1) player calls come before the first row, and `(k + 1) * n - 1` calls of frame
 * speed n for k such player calls. Each subtune has its own tempo.
 *
 * Restart window (`include/player.asm`, `HARDRST`, `ISHARDR`): bit 1 of the instrument's control byte performs the hard
 * restart two player calls before the note, at tick 0; otherwise bit 0 performs it one call before, at tick 1.
 *
 * SID model: a module does not store it. The 6581 is assumed, as for the other formats without a stored model.
 */

import fs from "node:fs/promises";
import path from "node:path";

import { Cpu6502 } from "../../../sidSourceEmulator.js";
import { CLOCK_HZ } from "../execution.js";
import type { RestartWindow } from "../types.js";
import type { NativeAdapter, NativeFailure, NativeOptions, NativeProject } from "./adapter.js";
import { AdapterError, failureOf, hashFiles, readToolFile, runTool, sha256, withTempDir } from "./pinnedTool.js";
import { restartWindowByEnvelope } from "./restartWindow.js";
import { readSidWizard, type SwmContainer } from "./sidwizardContainer.js";

export const SIDWIZARD_VERSION = "1.9.7";
const PINS = ["4f529be450ae9b5ba7694818b9b34ffbef3299175966fe45564a286e1ba94f05"];
/** SHA-256 of the assembled exporter for one and for two SIDs. */
const EXPORTER_PINS: Readonly<Record<number, string>> = {
  1: "31b05ebd6ae4a9e123da0d113b6fe6d7f3100201e75ea389aa151eff2a2d28ea",
  2: "65ffe6ae45bd43b09ea117bf761dbe330883fad85fa662d97b5dbf0dddd8c43d",
};
const FRAME_CYCLES = 63 * 312;

/** The assembler inputs of the source tree, relative to `native/sources`, sorted. */
export async function sidWizardSources(directory: string): Promise<string[]> {
  const found: string[] = [];
  const walk = async (relative: string) => {
    for (const entry of await fs.readdir(path.join(directory, relative), { withFileTypes: true })) {
      const name = path.posix.join(relative, entry.name);
      if (entry.isDirectory()) await walk(name);
      else if (/\.(asm|inc|cfg|src)$/.test(name)) found.push(name);
    }
  };
  await walk("").catch(() => { throw new AdapterError("player-unavailable", `${directory} is not a SID-Wizard source directory`); });
  if (!found.includes("exporter.asm")) throw new AdapterError("player-unavailable", `${directory} has no exporter.asm`);
  return found.sort();
}

async function findOnPath(name: string, env: NativeOptions["env"]): Promise<string> {
  for (const directory of (env.PATH ?? "").split(path.delimiter)) {
    const candidate = path.join(directory, name);
    if (directory && (await fs.stat(candidate).then((s) => s.isFile(), () => false))) return candidate;
  }
  throw new AdapterError("player-unavailable", `${name} is not installed`);
}

/** The exporter program for `sids` SID chips, assembled from the pinned sources. */
async function assemble(sids: number, options: NativeOptions) {
  const root = options.env.SIDSOURCE_SIDWIZARD_DIR;
  if (!root) throw new AdapterError("player-unavailable", "SIDSOURCE_SIDWIZARD_DIR does not name a SID-Wizard source tree");
  const sources = path.join(root, "native", "sources");
  const files = await sidWizardSources(sources);
  const sourceHash = await hashFiles(sources, files);
  if (!PINS.includes(sourceHash)) throw new AdapterError("player-unverified", `the sources in ${sources} are not the pinned SID-Wizard ${SIDWIZARD_VERSION}`);
  const assembler = await findOnPath("64tass", options.env);
  return withTempDir(async (dir) => {
    // Only the hashed files are copied; the assembler writes into the copy.
    for (const file of files) {
      await fs.mkdir(path.dirname(path.join(dir, file)), { recursive: true });
      await fs.copyFile(path.join(sources, file), path.join(dir, file));
    }
    await runTool(assembler, ["--dump-labels", "-C", "-a", "-Wno-deprecated", "-DEMULATOR=0", "-DTUI_ONLY=0", "-DOSCILLOSCOPE_SHOWS_ALL_CHANNELS=0",
      "-D", `SID_AMOUNT=${sids}`, "-D", "SFX_SUPPORT=0", "-D", "SLOWDOWN_SUPP=0", "-D", "SWP_EXPORT=0", "-D", "SWversion='1.9'", "-o", "exporter.prg", "-l", "labels.txt", "exporter.asm"], dir, { HOME: dir }, options);
    const labels = new Map<string, number>();
    for (const line of (await fs.readFile(path.join(dir, "labels.txt"), "utf8")).split("\n")) {
      const m = /^\S+:\d+:\d+: (\S+)\s*=\s*(\$[0-9a-f]+|\d+)$/i.exec(line.trim());
      if (m) labels.set(m[1]!, m[2]!.startsWith("$") ? parseInt(m[2]!.slice(1), 16) : Number(m[2]));
    }
    const prg = await fs.readFile(path.join(dir, "exporter.prg"));
    if (sha256(prg) !== EXPORTER_PINS[sids]) throw new AdapterError("player-unverified", `${assembler} does not assemble the pinned SID-Wizard exporter`);
    return { prg, labels, sourceHash, assemblerHash: sha256(await readToolFile(assembler)) };
  });
}

/** `CalcSIDaddID` of `settings.cfg`. */
export function secondSidAddress(id: number): number {
  const typical = [0xd420, 0xd500, 0xd600, 0xd7e0, 0xde00, 0xdf00];
  if (id < typical.length) return typical[id]!;
  const high = [0xd4, 0xd5, 0xd6, 0xd7, 0xde, 0xdf][(id - 4) >> 3];
  if (high === undefined) throw new AdapterError("no-adapter", `second SID address number ${id} is out of range`);
  return (high << 8) | (((id - 4) * 32) & 0xff);
}

function restartWindowOf(song: SwmContainer): RestartWindow {
  const calls = (control: number) => Math.min(3, (control & 2 ? 2 : control & 1) * song.frameSpeed);
  return restartWindowByEnvelope(song.instruments.map((i) => ({ ad: i.ad, sr: i.sr, calls: calls(i.control) })));
}

/** `project` is an .swm or .sws file. */
async function load(project: Uint8Array, options: NativeOptions): Promise<NativeProject> {
  const song = readSidWizard(project);
  const speed = song.frameSpeed;
  if (speed < 1 || speed > 8) throw new AdapterError("no-adapter", `frame speed ${speed} is not supported`);
  const exporter = await assemble(song.sids, options);
  const at = (name: string): number => {
    const value = exporter.labels.get(name);
    if (value === undefined) throw new AdapterError("player-unverified", `the SID-Wizard sources have no label ${name}`);
    return value;
  };
  const mem = new Uint8Array(65536);
  mem.set(exporter.prg.subarray(2), exporter.prg[0]! | (exporter.prg[1]! << 8));
  // The exporter loads the module without its load address to MUSICDATA.
  const data = project.subarray(2);
  if (at("MUSICDATA") + data.length > 0x10000) throw new AdapterError("player-failed", "the module does not fit into memory");
  mem.set(data, at("MUSICDATA"));
  const end = at("MUSICDATA") + data.length;
  mem[at("compzptr")] = end & 255;
  mem[at("compzptr") + 1] = end >> 8;
  // The editor passes the address of the second SID to its exporter in memory.
  const sidAddresses = [0xd400];
  if (song.sids > 1) {
    const second = secondSidAddress(song.secondSidId);
    sidAddresses.push(second);
    mem[at("SID2add")] = second & 255;
    mem[at("SID2add") + 1] = second >> 8;
  }
  const cpu = new Cpu6502(mem);
  const call = (address: number, a = 0) => {
    mem[0x01ff] = 0xff; mem[0x01fe] = 0xfe; cpu.sp = 0xfd; cpu.pc = address; cpu.a = a;
    for (let i = 0; cpu.pc !== 0xffff; i++) {
      if (i >= 20_000_000 || cpu.jammed) throw new AdapterError("player-failed", `the SID-Wizard routine at $${address.toString(16)} does not return`);
      cpu.step();
    }
  };
  // The module names its player variant; the exporter copies it to the player address.
  call(at("altplayers.CopyPlayer"), song.driverType);
  call(at("preparetunedata"));
  call(at("setplayer"));
  // The end of the prepared data, after the pattern pointer tables (`depkptseq` call in `preparetunedata`).
  const last = mem[at("expoendadd")]! | (mem[at("expoendadd") + 1]! << 8);

  const player = at("PLAYERADDR");
  const start = speed === 1 ? player : at("CIAINIT");
  const cyclesPerCall = speed === 1 ? FRAME_CYCLES : ((mem[at("CiaFrameHi") + speed]! << 8) | mem[at("CiaFrameLo") + speed]!) + 1;
  const image = {
    memory: [{ address: start, data: mem.slice(start, last) }],
    initAddress: speed === 1 ? player : start,
    playAddress: speed === 1 ? player + 3 : at("CIAPLAY"),
    clock: "PAL" as const,
    cyclesPerCall,
    sidAddresses,
    sidModels: sidAddresses.map(() => "6581"),
    bankRegister: last <= 0xa000 ? 0x37 : 0x35,
  };
  // The player calls before the note: tick 2 starts it, or tick 1 when the tempo has no tick 2.
  const startupCalls = (subtune: number) => {
    const tempos = song.startTempos.slice(subtune * 3 * song.sids, (subtune + 1) * 3 * song.sids);
    const ticks = Math.min(...tempos.map((tempo) => (tempo >= 3 ? 2 : 1)), 2);
    return speed === 1 ? ticks : (ticks + 1) * speed - 1;
  };
  const restartWindow = restartWindowOf(song);
  const reason = "the module does not store it";
  return {
    player: {
      name: "SID-Wizard", version: SIDWIZARD_VERSION, sha256: exporter.sourceHash,
      options: { exporterSha256: sha256(exporter.prg), assemblerSha256: exporter.assemblerHash, sids: song.sids, driverType: song.driverType, frameSpeed: speed, playerAddress: player },
    },
    subtunes: Array.from({ length: song.subtunes }, (_, a) => ({ image: { ...image, a }, startupCalls: startupCalls(a), restartWindow })),
    assumptions: [
      { field: "clock", value: "PAL", reason },
      { field: "sidModel", value: "6581", reason },
      { field: "callRate", value: CLOCK_HZ.PAL / cyclesPerCall, reason: `${reason}; it follows from the frame speed and the assumed clock` },
    ],
  };
}

export const sidWizardAdapter: NativeAdapter = {
  format: "sidwizard",
  load: (project, options): Promise<NativeProject | NativeFailure> => load(project, options).catch(failureOf),
};
