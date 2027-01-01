// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner

/** Types of the native conversion verifier, specified in `doc/conversion-guarantees.md` (rules `V01` and so on). */

export type ClockName = "PAL" | "NTSC";

/** What a native adapter supplies for one subtune: a C64 with the player and the song in memory. */
export type MachineImage = {
  memory: readonly { address: number; data: Uint8Array }[];
  initAddress: number;
  playAddress: number;
  a?: number;
  x?: number;
  y?: number;
  clock: ClockName;
  cyclesPerCall: number;
  /** Base address of each SID; the index is the `sid` of a write. */
  sidAddresses: readonly number[];
  sidModels?: readonly string[];
  /** Initial value of $01. */
  bankRegister: number;
};

export type InconclusiveReason =
  | "player-unavailable" | "player-unverified" | "player-failed" | "no-adapter" | "timeout" | "horizon-limited"
  | "empty-comparison" | "unsupported-runtime" | "unexplained-bytes" | "unknown-element" | "environment-mismatch";

export type CaptureFailure = { reason: InconclusiveReason; message: string; call: number };

/**
 * One captured execution (section 5). Call 0 is the init routine, the player calls follow from 1. The writes of call `n`
 * are the entries `first[n]` up to `first[n + 1]`. With `loop`, the machine state at the start of call
 * `loop.start + loop.period` equals the state at the start of call `loop.start`, so every later call repeats a captured one.
 */
export type Execution = {
  clock: ClockName;
  frequency: number;
  cyclesPerCall: number;
  sidAddresses: readonly number[];
  sidModels?: readonly string[];
  /** Number of player calls captured. */
  calls: number;
  loop?: { start: number; period: number };
  /** Set when the init routine set CIA 1 timer A, to `cyclesPerCall`. */
  ciaTimer?: boolean;
  /** Player call `n` is entered at cycle `(firstSlot + n - 1) * cyclesPerCall`. */
  firstSlot: number;
  first: Uint32Array;
  /** CPU cycle of each write, counted from the entry of the init routine. */
  cycle: Float64Array;
  sid: Uint8Array;
  register: Uint8Array;
  value: Uint8Array;
  /** Set when the run stopped early. Only complete calls are kept. */
  failure?: CaptureFailure;
  /** Highest CPU cycle count of one player call among the captured calls, without the VIC's cycle stealing. */
  peakCallCycles?: number;
  /** Zero page addresses (above the processor port) that the init routine or the player wrote, ascending. */
  zeroPageWritten?: readonly number[];
  environment: Record<string, unknown>;
  /**
   * Set when the writes have no time inside a player call. Every `cycle` is then the entry of its call, the level `cycle`
   * cannot be reached, the distance limit of the level `tolerance` is one call, and `environment.emulator` is not compared,
   * because the writes do not come from an emulated CPU.
   */
  timing?: "call";
};

export type Status = "PASS" | "FAIL" | "INCONCLUSIVE" | "NOT_RUN";

export type DivergenceKind = "missing-write" | "extra-write" | "value" | "order" | "timing" | "length";

/** A counterexample (V32). `sid` and `voice` count from 1; `expected` belongs to the reference. */
export type Divergence = {
  subtune: number;
  call: number;
  cycle: { reference?: number; candidate?: number };
  seconds: number;
  sid?: number;
  voice?: number;
  register?: number;
  expected?: number;
  observed?: number;
  kind: DivergenceKind;
};

/** The compared range of a subtune (V41, V42). `calls` counts player calls of the reference. */
export type Horizon = {
  complete: boolean;
  basis: "recurrence" | "two-passes" | "limit";
  calls: number;
  seconds: number;
  loopStart?: number;
  loopCalls?: number;
};

export type SubtunePair = {
  /** Subtune number as reported, from 1. */
  index: number;
  /** Absent when the subtune was not run; `reason` then says why (V40). */
  reference?: Execution;
  candidate?: Execution;
  reason?: InconclusiveReason;
  /** Calls by which the candidate starts later than the reference (V33). */
  alignment: number;
  /** Set when a file of either side does not store its SID addresses, so that the report lists them as assumed (V24). */
  sidAddressesAssumed?: boolean;
};

export type SubtuneSummary = { index: number; alignment: number; horizon?: Horizon; silent?: boolean };

export type CompareNativeOptions = {
  /** Player calls of the reference compared at most for each subtune (V43). */
  limitCalls?: number;
};

export type RegisterLevel = "cycle" | "call" | "tolerance";

export type RegisterResult = {
  status: Status;
  reason?: InconclusiveReason;
  message?: string;
  compared: number;
  level: RegisterLevel | "none";
  limits: { cycles: number };
  removedRepeats: { reference: number; candidate: number };
  maxCycleDistance: number;
  firstDivergence: Partial<Record<RegisterLevel, Divergence>>;
  subtunes: SubtuneSummary[];
};

export type GateOn = { sid: number; voice: number; call: number; attackDecay: number; sustainRelease: number };

/** The hard restart length in calls that an adapter declares for the instrument of a gate-on, at most 3 (V21). */
export type RestartWindow = (gateOn: GateOn, subtune: number) => number;

export type MusicalOptions = CompareNativeOptions & {
  restartWindows?: { reference?: RestartWindow; candidate?: RestartWindow };
};

export type MusicalResult = {
  status: Status;
  reason?: InconclusiveReason;
  message?: string;
  compared: number;
  restartDifferences: number;
  /** Differences of registers that cannot be heard yet (V26). */
  idleDifferences: number;
  tolerances: { cents: number; frequencyUnits: number; pulse: number; cutoff: number; restartCalls: number };
  firstDivergence?: Divergence;
  subtunes: SubtuneSummary[];
};
