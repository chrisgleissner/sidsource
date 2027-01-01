// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// The envelope generator of the SID as the registers drive it. The chip counts cycles up to the period of the present rate,
// and a counter that is already past the period of a new rate goes on to 32768 first. An attack, decay or release can
// therefore begin 33 ms late, depending on the cycles of the writes.

/** Cycles per envelope step for each rate; a decay and a release take more periods for a step at low levels. */
const PERIODS = [9, 32, 63, 95, 149, 220, 267, 313, 392, 977, 1954, 3126, 3907, 11_720, 19_532, 31_251];
/**
 * Periods for a step of a decay or release, which the chip sets when the level passes one of these values, upwards as well as
 * downwards. A release from within an attack therefore keeps the periods of the last value that the attack passed.
 */
const PERIODS_PER_STEP: Readonly<Record<number, number>> = { 255: 1, 93: 2, 54: 4, 26: 8, 14: 16, 6: 30, 0: 1 };
export const COUNTER_CYCLES = 0x7fff;

export interface Envelope {
  /** Control register, attack and decay, sustain and release as they hold since `at`. */
  ctrl: number;
  ad: number;
  sr: number;
  /** The envelope rises: from a gate that goes on until level 255. */
  attack: boolean;
  level: number;
  /** Cycles counted towards the next step. */
  counter: number;
  /** Periods counted towards the next step of a decay or release, and how many that step takes. */
  slow: number;
  perStep: number;
  /** The cycle up to which the generator has run. */
  at: number;
}

/**
 * Runs to `cycle` with the present registers. `matched` is called each time the counter reaches its period, which is where
 * the level can change.
 */
export function advanceEnvelope(e: Envelope, cycle: number, matched?: (at: number, period: number, rose: boolean) => void): void {
  const gate = e.ctrl & 1;
  while (e.at < cycle) {
    const period = PERIODS[!gate ? e.sr & 15 : e.attack ? e.ad >> 4 : e.ad & 15]!;
    const wait = (e.counter < period ? 0 : COUNTER_CYCLES) + period - e.counter;
    if (e.at + wait > cycle) { e.counter += cycle - e.at; e.at = cycle; return; }
    e.at += wait;
    e.counter = 0;
    const at = e.at, rose = gate === 1 && e.attack;
    // The level stays at 0 and at the sustain level, and only the counter goes on.
    const stays = !rose && (e.level === 0 || (gate === 1 && e.level === (e.sr >> 4) * 17));
    // The count of the periods has 8 bits and is compared for equality.
    if (rose || (!stays && (e.slow = (e.slow + 1) & 255) === e.perStep)) {
      e.slow = 0;
      e.level = rose ? Math.min(255, e.level + 1) : e.level - 1;
      e.perStep = PERIODS_PER_STEP[e.level] ?? e.perStep;
      if (rose && e.level === 255) e.attack = false;
    }
    matched?.(at, period, rose);
    // Nothing more can be matched while the level stays, and the counter is where whole periods leave it.
    if (stays) { e.counter = (cycle - at) % period; e.at = cycle; }
  }
}
