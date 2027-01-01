// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// Recognises SID-Wizard's players by fingerprint: data/sidwizard-player/players.json, written by
// scripts/genSidWizardPlayers.mjs from the released sources, holds for every player the places that differ between tunes
// and a SHA-256 of all other bytes.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export interface SwPlayerShape {
  slots: Array<[at: number, pointer: number, adjust: number]>;
  /** Operands that hold an address of the second or third SID, with the register number. */
  sidSlots: Array<Array<[at: number, register: number]>>;
  /** Offset of the tune header, the variables, and the variables that hold the frame speed and the SID addresses. */
  header: number;
  variables: [from: number, to: number];
  frameSpeed: number;
  sidIds: number[];
  /** Offsets of the 95 high and low bytes of the frequency table that the exporter replaces for another tuning. */
  freqHigh: number;
  freqLow: number;
}

export interface SwPlayer extends SwPlayerShape {
  version: string;
  sids: number;
  type: number;
  name: string;
  length: number;
  strict: string;
  loose: string;
  subtunes: boolean;
  /** Offsets of the address high bytes that move with the player. */
  reloc: number[];
  /** Operands that the player writes itself. */
  modified: number[];
}

/** The code with every place that depends on the tune, or on the time it was saved at, set to 0. */
export function normalisedPlayer(code: Uint8Array, shape: SwPlayerShape & { modified: number[] }, loose: boolean): Uint8Array {
  const out = Uint8Array.from(code);
  const clear = (from: number, count: number): void => { out.fill(0, from, from + count); };
  for (const [at] of shape.slots) clear(at, 2);
  for (const chip of shape.sidSlots) for (const [at] of chip) clear(at, 2);
  clear(shape.header, 64);
  clear(shape.frameSpeed, 1);
  for (const at of shape.sidIds) clear(at, 1);
  clear(shape.freqHigh, 95);
  clear(shape.freqLow, 95);
  if (loose) {
    clear(shape.variables[0], shape.variables[1] - shape.variables[0]);
    for (const at of shape.modified) clear(at, 1);
  }
  return out;
}

export const fingerprint = (bytes: ArrayLike<number>): string => createHash("sha256").update(Uint8Array.from(bytes)).digest("hex").slice(0, 32);

export interface SwTimerBlock { length: number; hash: string; reloc: number[]; frames: [high: number, low: number]; play: number }

export interface SwPlayerTable { players: SwPlayer[]; tunings: Record<string, string>; cia: SwTimerBlock[] }

let table: SwPlayerTable | undefined;

export function sidWizardPlayers(): SwPlayerTable {
  if (table) return table;
  const raw = JSON.parse(readFileSync(new URL("../../../data/sidwizard-player/players.json", import.meta.url), "utf8")) as
    Omit<SwPlayerTable, "players"> & { players: Array<Omit<SwPlayer, "reloc" | "modified"> & { reloc: string; modified: string }> };
  const absolute = (deltas: string): number[] => {
    let at = 0;
    return deltas ? deltas.split(" ").map((d) => (at += parseInt(d, 36))) : [];
  };
  return (table = { ...raw, players: raw.players.map((p) => ({ ...p, reloc: absolute(p.reloc), modified: absolute(p.modified) })) });
}

/** The player saved at `start`, as it would read at the address it was assembled for. */
function unrelocated(memory: Uint8Array, start: number, player: SwPlayer): Uint8Array {
  const code = memory.slice(start, start + player.length);
  const pages = (start >> 8) - 0x10;
  for (const at of player.reloc) code[at] = (code[at]! - pages) & 0xff;
  return code;
}

export interface SwPlayerMatch {
  player: SwPlayer;
  start: number;
  /** The variables or self-written operands differ from a freshly saved tune. */
  played: boolean;
}

/** The player at `start`: first a freshly saved one, then one saved after it has played. */
export function matchSidWizardPlayer(memory: Uint8Array, start: number, end: number): SwPlayerMatch | undefined {
  if ((start & 0xff) !== 0 || memory[start] !== 0x4c) return undefined;
  const { players } = sidWizardPlayers();
  const candidates = players.filter((p) => start + p.length <= end);
  const codes = candidates.map((player) => unrelocated(memory, start, player));
  for (const played of [false, true]) {
    for (const [i, player] of candidates.entries()) {
      if (fingerprint(normalisedPlayer(codes[i]!, player, played)) === (played ? player.loose : player.strict)) return { player, start, played };
    }
  }
  return undefined;
}
