// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// Runs the player of a compiled score on the 6502 emulator and records its register writes call by call. No sound is
// made, so a position far into a tune is reached in milliseconds.

import { Cpu6502 } from "../../sidSourceEmulator.js";
import { SidSourceOperationError } from "../../cliCore.js";
import type { SidClock } from "../../engine/types.js";

/** Cycles between two calls of a player that runs once per video frame. */
const FRAME_CYCLES: Record<SidClock, number> = { PAL: 19_656, NTSC: 17_095 };
const TIMER_LOW = 0xdc04, TIMER_HIGH = 0xdc05;
/** A player call that takes more instructions than this never returns. */
const MAX_STEPS = 400_000;
const RETURN = 0x0001;

/** The register writes of consecutive player calls. */
export interface CallLog {
  /** Index of the first call. */
  first: number;
  /** Index into `events` of the first event of each call, and the end. One event is two numbers. */
  starts: Uint32Array;
  /** Per event: the cycle within the call, then the address times 256 plus the value. */
  events: Uint32Array;
}

/** True for a register that is sent to the sound engine: a SID, or the timer that sets the call rate. */
const isForwarded = (address: number): boolean =>
  (address >= 0xd400 && address < 0xd800) || (address >= 0xde00 && address < 0xe000) || address === TIMER_LOW || address === TIMER_HIGH;

export class PlayerTrace {
  /** Index of the next call. */
  call = 0;
  private readonly cpu: Cpu6502;
  private readonly play: number;
  private readonly written = new Set<number>();
  private record: number[] | undefined;
  private callStart = 0;

  constructor(sid: Uint8Array, clock: SidClock) {
    const view = new DataView(sid.buffer, sid.byteOffset, sid.byteLength);
    const offset = view.getUint16(6);
    const loadField = view.getUint16(8);
    const load = loadField || (sid[offset]! | (sid[offset + 1]! << 8));
    const mem = new Uint8Array(0x10000);
    mem.set(sid.subarray(offset + (loadField ? 0 : 2)), load);
    mem[1] = 0x37;
    this.play = view.getUint16(12);
    if (!this.play) throw new SidSourceOperationError("input", "this score installs its own interrupt, which sidsource live cannot continue; use sidsource watch");
    this.cpu = new Cpu6502(mem, {
      write: (address, value) => {
        if (address < 0xd400 || !isForwarded(address)) return;
        this.written.add(address);
        this.record?.push(this.cpu.cycles - this.callStart, address * 256 + value);
      },
      // `short_step` starts CIA 2 timer A once and polls its start bit: the first read takes the time of the latch.
      read: (address) => {
        if (address !== 0xdd0e || !(mem[address]! & 1)) return undefined;
        this.cpu.cycles += mem[0xdd04]! | (mem[0xdd05]! << 8);
        return (mem[address] = mem[address]! & 0xfe);
      },
    });
    // The header says whether the timer or the video frame calls the player; both become a timer here.
    const timer = view.getUint32(0x12) & 1 ? 0 : FRAME_CYCLES[clock] - 1;
    if (timer) this.poke(timer);
    this.run(view.getUint16(10));
    if (!this.written.has(TIMER_LOW) || !this.written.has(TIMER_HIGH)) this.poke(timer || Math.round((clock === "PAL" ? 985_248 : 1_022_727) / 60) - 1);
  }

  private poke(timer: number): void {
    this.cpu.mem[TIMER_LOW] = timer & 0xff;
    this.cpu.mem[TIMER_HIGH] = timer >> 8;
    this.written.add(TIMER_LOW).add(TIMER_HIGH);
  }

  private run(address: number): void {
    const { cpu } = this;
    cpu.a = cpu.x = cpu.y = 0;
    cpu.sp = 0xfd;
    cpu.push((RETURN - 1) >> 8);
    cpu.push((RETURN - 1) & 0xff);
    cpu.pc = address;
    this.callStart = cpu.cycles;
    for (let steps = 0; cpu.pc !== RETURN; steps++) {
      if (steps > MAX_STEPS || cpu.jammed) throw new SidSourceOperationError("internal", "the player of this score did not return");
      cpu.step();
    }
  }

  /** Runs up to call `call` without a record. */
  skipTo(call: number): void {
    while (this.call < call) { this.run(this.play); this.call++; }
  }

  /** Every register written so far with its value: address * 256 + value. */
  state(): Uint32Array {
    return Uint32Array.from([...this.written].sort((a, b) => a - b), (address) => address * 256 + this.cpu.mem[address]!);
  }

  log(count: number): CallLog {
    const events: number[] = [];
    const starts = new Uint32Array(count + 1);
    const first = this.call;
    this.record = events;
    try {
      for (let i = 0; i < count; i++) {
        starts[i] = events.length;
        this.run(this.play);
        this.call++;
      }
    } finally {
      this.record = undefined;
    }
    starts[count] = events.length;
    return { first, starts, events: Uint32Array.from(events) };
  }
}
