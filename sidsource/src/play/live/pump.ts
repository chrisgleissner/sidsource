// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// One SID engine that never stops. It runs a small C64 program whose play routine executes the code in a ring of slots.
// Before each call this class writes a slot: the register writes that a version of the score makes in one player call,
// as 6502 code with the same distances in cycles. Another version therefore takes over between two calls, on the same
// SID, and a note that both versions hold sounds on.
//
// libsidplayfp-wasm has no function to write C64 memory. render() returns a view of the memory of the WebAssembly
// module, and the C64 memory is found in it by a marker in the program.

import { randomBytes } from "node:crypto";
import { SidSourceOperationError } from "../../cliCore.js";
import type { SidClock, SidEmulation } from "../../engine/types.js";

const PROGRAM = 0x1000, READY = 0x1100, SLOT = 0x1110, COUNT = 0x1111, MARKER = 0x1120, RING = 0x2000;
const SLOTS = 8, SLOT_BYTES = 0x1000, END = RING + SLOTS * SLOT_BYTES;
const CLOCK_HZ: Record<SidClock, number> = { PAL: 985_248, NTSC: 1_022_727 };
const TIMER_LOW = 0xdc04;

interface Context {
  configure(sampleRate: number, stereo: boolean): boolean;
  setEmulationConfig(config: Record<string, unknown>): boolean;
  loadSidBuffer(data: Uint8Array): boolean;
  render(cycles: number): Int16Array | null;
  getLastError(): string;
  delete(): void;
}
interface EngineModule { SidPlayerContext: new () => Context }

const modules = new Map<SidEmulation, Promise<EngineModule>>();
export function loadEngine(emulation: SidEmulation): Promise<EngineModule> {
  let found = modules.get(emulation);
  if (!found) {
    const name = ["libsidplayfp", "wasm"].join("-");
    found = import(name).then((loaded: { loadLibsidplayfp(options: object): Promise<EngineModule> }) => loaded.loadLibsidplayfp({ engine: emulation }));
    modules.set(emulation, found);
  }
  return found;
}

export interface PumpOptions {
  /** A SID file of the score; its header says which SIDs there are. */
  sid: Uint8Array;
  clock: SidClock;
  sampleRate: number;
  model?: "6581" | "8580";
}

const lo = (n: number) => n & 0xff, hi = (n: number) => n >> 8;

/** The SID file of the program: the header of the score's file with this program in place of the score's. */
function pumpFile(sid: Uint8Array, marker: Uint8Array): Uint8Array {
  const offset = (sid[6]! << 8) | sid[7]!;
  const file = new Uint8Array(offset + 2 + END - PROGRAM);
  file.set(sid.subarray(0, offset));
  const word = (at: number, value: number) => { file[at] = hi(value); file[at + 1] = lo(value); };
  word(8, 0); word(10, PROGRAM); word(12, PROGRAM + 0x20); word(14, 1); word(16, 1);
  file.set([0, 0, 0, 1], 0x12); // the timer calls the player
  file[0x78] = file[0x79] = 0; // any free page may hold the engine's driver
  file[offset] = lo(PROGRAM);
  file[offset + 1] = hi(PROGRAM);
  const put = (address: number, bytes: ArrayLike<number>) => file.set(bytes, offset + 2 + address - PROGRAM);
  put(PROGRAM, [0xa9, 0x00, 0x8d, 0x04, 0xdc, 0xa9, 0x20, 0x8d, 0x05, 0xdc, 0x60]);
  put(PROGRAM + 0x20, [
    0xae, lo(SLOT), hi(SLOT), //        LDX slot
    0xbd, lo(READY), hi(READY), //      LDA ready,X
    0xf0, 0x0e, //                      BEQ done
    0x8a, 0x0a, 0x0a, 0x0a, 0x0a, //    TXA, 4 x ASL
    0x69, hi(RING), //                  ADC #>ring (carry is clear)
    0x8d, lo(PROGRAM + 0x34), hi(PROGRAM + 0x34), // STA the high byte of the jump
    0x4c, lo(RING), hi(RING), //        JMP the code of the slot
    0x60, 0x60, //                      done: RTS
  ]);
  // Behind the writes of a slot: mark it as used and go on to the next one.
  put(PROGRAM + 0x40, [
    0xae, lo(SLOT), hi(SLOT), 0xa9, 0x00, 0x9d, lo(READY), hi(READY), //  ready[slot] = 0
    0xe8, 0x8a, 0x29, SLOTS - 1, 0x8d, lo(SLOT), hi(SLOT), //             slot = (slot + 1) % SLOTS
    0xee, lo(COUNT), hi(COUNT), 0x60,
  ]);
  put(MARKER, marker);
  return file;
}

/** Code that makes `events` with the distances they had, as far as the time of a write allows. */
export function slotCode(events: ArrayLike<number>): number[] {
  const code: number[] = [];
  const room = SLOT_BYTES - 8;
  let now = 0;
  for (let i = 0; i < events.length; i += 2) {
    const entry = events[i + 1]!;
    const left = events.length - i;
    // LDA #, STA absolute: the write is in the last of 6 cycles.
    let gap = i === 0 ? 0 : events[i]! - events[0]! - now - 6;
    now += 6;
    // The writes that follow need 5 bytes each; without room for a delay they follow at once.
    while (gap >= 2 && code.length + left / 2 * 5 + 4 < room) {
      if (gap >= 8) {
        // LDX #n, DEX, BNE: 5n + 1 cycles
        const n = Math.min(255, Math.floor((gap - 3) / 5));
        code.push(0xa2, n, 0xca, 0xd0, 0xfd);
        gap -= 5 * n + 1; now += 5 * n + 1;
      } else if (gap === 3 || gap === 5 || gap === 7) { code.push(0x24, 0x02); gap -= 3; now += 3; } else { code.push(0xea); gap -= 2; now += 2; }
    }
    if (code.length + 5 > room) throw new SidSourceOperationError("limit_exceeded", "one player call of this score makes too many register writes for sidsource live");
    code.push(0xa9, entry & 0xff, 0x8d, (entry >>> 8) & 0xff, entry >>> 16);
  }
  code.push(0x4c, lo(PROGRAM + 0x40), hi(PROGRAM + 0x40));
  return code;
}

/** What identifies the SIDs of a file: a version with other SIDs needs another engine. */
export const chipKey = (sid: Uint8Array): string => Buffer.from(sid.subarray(0x76, (sid[6]! << 8) | sid[7]!)).toString("hex");

export class SidPump {
  /** The registers as the engine has been told to set them. */
  readonly registers = new Map<number, number>();
  private readonly context: Context;
  private base = 0;
  private memory!: ArrayBufferLike;
  /** The writes of the slots that are filled and not started, the oldest first. */
  private queued = 0;
  private head = 0;
  private count = 0;

  constructor(engine: EngineModule, private readonly options: PumpOptions) {
    const { clock, sampleRate, model } = options;
    this.context = new engine.SidPlayerContext();
    try {
      const marker = randomBytes(32);
      if (!this.context.configure(sampleRate, false)) throw new Error(this.context.getLastError());
      this.context.setEmulationConfig({ ...(model ? { sidModel: model === "6581" ? "MOS6581" : "MOS8580", forceSidModel: true } : {}), c64Model: clock, forceC64Model: true, powerOnDelay: 0 });
      if (!this.context.loadSidBuffer(pumpFile(options.sid, marker))) throw new Error(this.context.getLastError());
      this.find(marker);
    } catch (error) {
      this.context.delete();
      throw error instanceof SidSourceOperationError ? error : new SidSourceOperationError("engine_unavailable", `the sound engine cannot be started: ${(error as Error).message}`);
    }
  }

  /** Finds the C64 memory: of the copies of the program, the one in which it runs. */
  private find(marker: Uint8Array): void {
    this.slice(1000);
    const copies: number[] = [];
    const heap = Buffer.from(this.memory);
    for (let at = heap.indexOf(marker); at >= 0; at = heap.indexOf(marker, at + 1)) copies.push(at - MARKER);
    // Every copy gets one empty slot; only the C64 executes it.
    for (const base of copies) heap.set([0x4c, lo(PROGRAM + 0x40), hi(PROGRAM + 0x40)], base + RING);
    for (const base of copies) heap[base + READY] = 1;
    for (let i = 0; i < 40; i++) {
      this.slice(5000);
      const now = new Uint8Array(this.memory);
      const base = copies.find((copy) => now[copy + COUNT] === 1);
      if (base === undefined) continue;
      this.base = base;
      this.head = this.count = 1;
      return;
    }
    throw new SidSourceOperationError("engine_unavailable", "this version of the sound engine (libsidplayfp-wasm) does not support sidsource live; reinstall sidsource");
  }

  private slice(cycles: number): Int16Array {
    const view = this.context.render(cycles);
    if (!view) throw new SidSourceOperationError("engine_unavailable", this.context.getLastError() || "the sound engine failed");
    // A render too short for one sample returns an empty array with a buffer of its own, not the memory of the engine.
    if (view.length) this.memory = view.buffer;
    return view.slice();
  }

  private get heap(): Uint8Array { return new Uint8Array(this.memory, this.base, 0x10000); }

  private settle(): void {
    const now = this.heap[COUNT]!;
    const done = (now - this.count) & 0xff;
    this.count = now;
    this.queued -= done;
    this.head = (this.head + done) % SLOTS;
  }

  /** Cycles between two calls at the present setting of the timer. */
  private get period(): number {
    return 1 + ((this.registers.get(TIMER_LOW) ?? 0) | ((this.registers.get(TIMER_LOW + 1) ?? 0x20) << 8));
  }

  /**
   * Renders about `seconds` of sound. `next` gives the writes of the next call; without them the SID holds its sound.
   */
  render(seconds: number, next: () => ArrayLike<number> | undefined): Int16Array {
    const cycles = Math.round(seconds * CLOCK_HZ[this.options.clock]);
    const parts: Int16Array[] = [];
    // One slot at a time is filled ahead, so that a new version waits for no old call.
    for (let left = cycles; left > 0;) {
      this.settle();
      if (this.queued === 0) {
        const events = next();
        if (events) this.fill(events);
      }
      const step = Math.max(50, Math.min(left, Math.floor(this.period / 2)));
      parts.push(this.slice(step));
      left -= step;
    }
    this.settle();
    if (parts.length === 1) return parts[0]!;
    const out = new Int16Array(parts.reduce((sum, part) => sum + part.length, 0));
    let at = 0;
    for (const part of parts) { out.set(part, at); at += part.length; }
    return out;
  }

  /** Calls that were handed over and have not begun. */
  get waiting(): number { return this.queued; }

  private fill(events: ArrayLike<number>): void {
    const heap = this.heap;
    const slot = (this.head + this.queued) % SLOTS;
    heap.set(slotCode(events), RING + slot * SLOT_BYTES);
    heap[READY + slot] = 1;
    this.queued++;
    for (let e = 1; e < events.length; e += 2) this.registers.set(events[e]! >>> 8, events[e]! & 0xff);
  }

  dispose(): void { this.context.delete(); }
}

/** The writes that turn the registers `from` into `to`: per voice the control register last, so that notes start complete. */
export function registerChanges(from: ReadonlyMap<number, number>, to: ReadonlyMap<number, number>): number[] {
  const order = [0, 1, 2, 3, 5, 6, 4];
  const rank = (address: number) => {
    const offset = address & 0x1f;
    return address >= 0xdc00 && address < 0xdd00 ? address : (address & ~0x1f) + (offset < 21 ? Math.floor(offset / 7) * 7 + order.indexOf(offset % 7) : offset);
  };
  const out: number[] = [];
  for (const address of [...new Set([...from.keys(), ...to.keys()])].sort((a, b) => rank(a) - rank(b))) {
    const value = to.get(address) ?? 0;
    if (from.get(address) !== value) out.push(0, address * 256 + value);
  }
  return out;
}
