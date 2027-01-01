// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner

/**
 * Runs a machine image on the 6502 interpreter and records the SID writes (section 5). The environment models the
 * processor port with its ROM, RAM and I/O banking and write access to the SIDs. It has no ROMs, no VIC, no CIA and no
 * interrupts: a read of any of these ends the run with `unsupported-runtime`. Of the CIAs it follows only the writes with
 * which an init routine sets the call rate by CIA 1 timer A.
 *
 * The run ends early when the machine state at the start of a call equals an earlier one (V41). A hash of the state
 * finds candidates and a journal of the changed bytes confirms them byte for byte.
 */

import { Cpu6502 } from "../../sidSourceEmulator.js";
import type { CaptureFailure, Execution, InconclusiveReason, MachineImage } from "./types.js";

export const DEFAULT_LIMIT_CALLS = 90_000;
export const MAX_ALIGNMENT = 64;
export const CLOCK_HZ = { PAL: 985_248, NTSC: 1_022_727 } as const;
export const SID_REGISTERS = 25;
/** Cycles of a video frame. An image with another call interval is called by CIA 1 timer A. */
export const FRAME_CYCLES = { PAL: 63 * 312, NTSC: 65 * 263 } as const;
/** The latch of CIA 1 timer A as the KERNAL leaves it (`IOINIT`), the value of a byte that a player does not write. */
const KERNAL_LATCH = { PAL: 0x4025, NTSC: 0x4295 } as const;

const RETURN_TRAP = 0xfff0;
const INIT_BUDGET = 20_000_000;
const RAM_BYTES = 0x10000;

export type CaptureOptions = {
  /** Player calls to run at most. The default covers the default horizon and the largest alignment. */
  maxCalls?: number;
  /** `Date.now()` value after which the run ends with `timeout`. */
  deadline?: number;
  /** Told the CPU cycles of the init routine and of each call; the run ends with `timeout` when it returns true. */
  spend?: (cycles: number) => boolean;
  /** Cycles the init routine may take. */
  initBudget?: number;
};

class Stop extends Error {
  constructor(readonly reason: InconclusiveReason, message: string) { super(message); }
}

class Growable<T extends Uint8Array | Uint32Array | Float64Array> {
  length = 0;
  data: T;
  constructor(private readonly make: (n: number) => T) { this.data = make(4096); }
  push(value: number): void {
    if (this.length === this.data.length) {
      const next = this.make(this.length * 2);
      next.set(this.data);
      this.data = next;
    }
    this.data[this.length++] = value;
  }
  take(length = this.length): T { return this.data.slice(0, length) as T; }
}
const u8 = () => new Growable((n) => new Uint8Array(n));
const u32 = () => new Growable((n) => new Uint32Array(n));
const f64 = () => new Growable((n) => new Float64Array(n));

export function mix(key: number): number {
  let h = Math.imul(key + 1, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  return h ^ (h >>> 13);
}

/**
 * Whether a write to the I/O area asks for an interrupt source that is not modelled (section 6): it enables an interrupt
 * of the VIC or of a CIA, or it starts or reloads a CIA timer. Disabling and acknowledging are allowed, because players
 * do that in their init routine.
 */
function interruptRequest(address: number, value: number): string | undefined {
  // The VIC repeats every 64 bytes up to $D3FF. A write to $D019 can only acknowledge.
  if (address < 0xd400) return (address & 0x3f) === 0x1a && value & 0x0f ? "enables a VIC interrupt" : undefined;
  if (address < 0xdc00 || address > 0xddff) return undefined;
  const register = address & 0x0f;
  if (register >= 4 && register <= 7) return "loads a CIA timer";
  if (register === 0x0d) return value & 0x80 && value & 0x1f ? "enables a CIA interrupt" : undefined;
  return register >= 0x0e && value & 0x11 ? "starts or reloads a CIA timer" : undefined;
}

export function captureExecution(image: MachineImage, options: CaptureOptions = {}): Execution {
  const maxCalls = options.maxCalls ?? DEFAULT_LIMIT_CALLS + MAX_ALIGNMENT;
  const period = image.cyclesPerCall;
  const mem = new Uint8Array(RAM_BYTES);
  for (const range of image.memory) mem.set(range.data, range.address);
  mem[0] = 0x2f;
  mem[1] = image.bankRegister;

  const sids = image.sidAddresses;
  const sidState = new Uint8Array(sids.length * SID_REGISTERS);
  const cycle = f64(), sid = u8(), register = u8(), value = u8(), first = u32();
  // Journal of state changes: the cell (RAM address, or RAM_BYTES + SID register) and its previous value.
  const cells = u32(), olds = u8(), journalAt = u32(), registersAt = f64();
  let hash = 0;
  const change = (cell: number, old: number, next: number) => {
    cells.push(cell);
    olds.push(old);
    hash ^= mix(cell * 256 + old) ^ mix(cell * 256 + next);
  };

  // CIA 1 timer A (section 6): an init routine may load its latch and start it.
  let inInit = true, latch: number = KERNAL_LATCH[image.clock], control: number | undefined, timerSet = false;
  const framed = period === FRAME_CYCLES[image.clock];
  /** Started, continuous and counting CPU cycles. */
  const runs = (value: number) => (value & 0x29) === 0x01;
  /** Whether the write is one that the init routine may make to set the call rate. */
  const setsCallRate = (address: number, next: number): boolean => {
    if (address >> 8 !== 0xdc) return false;
    const register = address & 0x0f;
    if (!inInit) {
      if (register === 0x0e && (timerSet || !framed) && !runs(next)) {
        throw new Stop("unsupported-runtime", `the player stops or changes the mode of the CIA timer that calls it at $${address.toString(16)}`);
      }
      return false;
    }
    if (register === 0x04) latch = (latch & 0xff00) | next;
    else if (register === 0x05) latch = (latch & 0x00ff) | (next << 8);
    else if (register === 0x0e) {
      control = next;
      if (!runs(next)) return false;
    } else return false;
    timerSet = true;
    return true;
  };

  const zeroPage = new Set<number>();
  let peak = 0;
  const port = () => ((mem[1]! & mem[0]!) | (0x17 & ~mem[0]!)) & 0x3f;
  let entry = 0, cyclesAtEntry = 0;
  let restoreAddress = -1, restoreValue = 0;

  const sidOf = (address: number): number => {
    for (let i = 0; i < sids.length; i++) if (address >= sids[i]! && address < sids[i]! + 0x20) return i;
    // A SID at $D400 is mirrored through $D7FF.
    return address >= 0xd400 && address < 0xd800 ? sids.indexOf(0xd400) : -1;
  };

  const cpu: Cpu6502 = new Cpu6502(mem, {
    read(address) {
      if (address < 0xa000) return address === 1 ? port() : undefined;
      const p = port();
      const rom = address < 0xc000 ? (p & 3) === 3
        : address >= 0xe000 ? (p & 2) !== 0
          : address >= 0xd000 && (p & 3) !== 0;
      if (rom) throw new Stop("unsupported-runtime", `read of $${address.toString(16)}, which is ROM or I/O and not modelled`);
      return undefined;
    },
    write(address, next) {
      if (address >= 0xd000 && address < 0xe000) {
        const p = port();
        if ((p & 3) !== 0 && (p & 4) !== 0) {
          // The write goes to I/O, so the RAM below keeps its value.
          restoreAddress = address;
          restoreValue = mem[address]!;
          const request = setsCallRate(address, next) ? undefined : interruptRequest(address, next);
          if (request) throw new Stop("unsupported-runtime", `the player ${request} at $${address.toString(16)}, which is not modelled`);
          const chip = sidOf(address);
          const reg = address & 0x1f;
          if (chip < 0 || reg >= SID_REGISTERS) return;
          cycle.push(entry + cpu.cycles - cyclesAtEntry - 1);
          sid.push(chip);
          register.push(reg);
          value.push(next);
          const at = chip * SID_REGISTERS + reg;
          if (sidState[at] !== next) {
            change(RAM_BYTES + at, sidState[at]!, next);
            sidState[at] = next;
          }
          return;
        }
      }
      if (address > 1 && address < 0x100) zeroPage.add(address);
      // Page 1 is compared at the call boundaries, because pushes do not pass this hook.
      if (address >> 8 !== 1 && mem[address] !== next) change(address, mem[address]!, next);
    },
  });

  const stack = mem.slice(0x100, 0x200);
  const syncStack = () => {
    for (let i = 0; i < 256; i++) {
      const next = mem[0x100 + i]!;
      if (next !== stack[i]) {
        change(0x100 + i, stack[i]!, next);
        stack[i] = next;
      }
    }
  };

  const run = (address: number, budget: number) => {
    cpu.push((RETURN_TRAP - 1) >> 8);
    cpu.push((RETURN_TRAP - 1) & 0xff);
    const base = (cpu.sp + 2) & 0xff;
    cpu.pc = address;
    cyclesAtEntry = cpu.cycles;
    while (!(cpu.pc === RETURN_TRAP && cpu.sp === base)) {
      if (mem[cpu.pc] === 0) throw new Stop("unsupported-runtime", `BRK at $${cpu.pc.toString(16)}: interrupts are not modelled`);
      cpu.step();
      if (restoreAddress >= 0) {
        mem[restoreAddress] = restoreValue;
        restoreAddress = -1;
      }
      if (cpu.jammed) throw new Stop("player-failed", `CPU jammed at $${cpu.pc.toString(16)}`);
      if (cpu.cycles - cyclesAtEntry > budget) throw new Stop("player-failed", `the call of $${address.toString(16)} exceeds ${budget} cycles`);
    }
    return cpu.cycles - cyclesAtEntry;
  };

  const registers = () => cpu.a + 256 * (cpu.x + 256 * (cpu.y + 256 * (cpu.sp + 256 * cpu.status(false))));
  const seenAt = new Uint32Array(RAM_BYTES + sidState.length);
  let generation = 0;
  const sameState = (boundary: number, now: number): boolean => {
    if (registersAt.data[boundary] !== now) return false;
    generation++;
    // The first journal entry of a cell after the boundary holds the value the cell had at the boundary.
    for (let i = journalAt.data[boundary]!; i < cells.length; i++) {
      const cell = cells.data[i]!;
      if (seenAt[cell] === generation) continue;
      seenAt[cell] = generation;
      const current = cell < RAM_BYTES ? mem[cell]! : sidState[cell - RAM_BYTES]!;
      if (current !== olds.data[i]) return false;
    }
    return true;
  };

  let calls = 0, firstSlot = 1;
  let loop: Execution["loop"];
  let failure: CaptureFailure | undefined;
  let running = 0;
  first.push(0);
  try {
    if (!image.playAddress) throw new Stop("unsupported-runtime", "no play address: the player needs its own interrupt");
    cpu.a = image.a ?? 0;
    cpu.x = image.x ?? 0;
    cpu.y = image.y ?? 0;
    const spend = (cycles: number): number => {
      if (options.spend?.(cycles)) throw new Stop("timeout", "the cycle limit was reached");
      return cycles;
    };
    const initCycles = spend(run(image.initAddress, options.initBudget ?? INIT_BUDGET));
    inInit = false;
    if (timerSet && latch + 1 !== period) {
      throw new Stop("unsupported-runtime", `the init routine sets CIA 1 timer A to ${latch + 1} cycles, and the image declares ${period} cycles between calls`);
    }
    if ((timerSet || !framed) && control !== undefined && !runs(control)) {
      throw new Stop("unsupported-runtime", "the init routine leaves the CIA timer that calls the player stopped, in one-shot mode or counting another source");
    }
    firstSlot = Math.floor(initCycles / period) + 1;
    first.push(sid.length);
    const boundaries = new Map<number, number[]>();
    // Boundary `b` is the start of call `b + 1`.
    for (let boundary = 0; ; boundary++) {
      syncStack();
      const now = registers();
      const key = hash ^ mix(now % 0x100000000) ^ mix((now / 0x100000000) | 0);
      let list = boundaries.get(key);
      const earlier = list?.find((b) => sameState(b, now));
      if (earlier !== undefined) {
        loop = { start: earlier + 1, period: boundary - earlier };
        break;
      }
      if (boundary >= maxCalls) break;
      if (!list) boundaries.set(key, (list = []));
      list.push(boundary);
      journalAt.push(cells.length);
      registersAt.push(now);
      running = boundary + 1;
      if (options.deadline !== undefined && (boundary & 0xff) === 0 && Date.now() > options.deadline) {
        throw new Stop("timeout", "the time limit was reached");
      }
      entry = (firstSlot + boundary) * period;
      peak = Math.max(peak, spend(run(image.playAddress, period)));
      calls = running;
      first.push(sid.length);
    }
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
    failure = { reason: error.reason, message: error.message, call: running };
  }
  // Only the writes of completed calls are kept.
  const writes = first.data[first.length - 1]!;
  if (first.length === 1) first.push(0);
  return {
    clock: image.clock,
    frequency: CLOCK_HZ[image.clock],
    cyclesPerCall: period,
    ...(timerSet ? { ciaTimer: true } : {}),
    sidAddresses: [...sids],
    ...(image.sidModels ? { sidModels: [...image.sidModels] } : {}),
    calls,
    ...(loop ? { loop } : {}),
    firstSlot,
    first: first.take(),
    cycle: cycle.take(writes),
    sid: sid.take(writes),
    register: register.take(writes),
    value: value.take(writes),
    ...(failure ? { failure } : {}),
    ...(calls ? { peakCallCycles: peak } : {}),
    zeroPageWritten: [...zeroPage].sort((a, b) => a - b),
    environment: {
      emulator: { name: "6502-toolkit Cpu6502", videoDma: false },
      startup: { ramFill: 0, bankRegister: image.bankRegister, sidRegisters: 0, powerOnDelay: 0 },
    },
  };
}

/** Player calls that can be read from an execution; a recurrence gives every later call. */
export const availableCalls = (run: Execution): number => (run.loop ? Infinity : run.calls);

export const callEntry = (run: Execution, call: number): number =>
  call === 0 ? 0 : (run.firstSlot + call - 1) * run.cyclesPerCall;

/** The writes of a call as indexes `from` to `to`; `cycle[i] + shift` is the cycle of write `i` in that call. */
export function callWrites(run: Execution, call: number): { from: number; to: number; shift: number } {
  let stored = call;
  if (call > run.calls && run.loop) stored = run.loop.start + ((call - run.loop.start) % run.loop.period);
  const shift = (call - stored) * run.cyclesPerCall;
  // An init routine that failed has no writes.
  return { from: run.first[stored] ?? 0, to: run.first[stored + 1] ?? 0, shift };
}
