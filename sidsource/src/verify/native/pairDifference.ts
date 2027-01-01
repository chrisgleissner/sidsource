// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner

/** Differences between two executions that their writes do not show. */

import { callTimed, divergence, type RunPair } from "./compareRegister.js";
import { DEFAULT_LIMIT_CALLS } from "./execution.js";
import type { Divergence, Execution } from "./types.js";

/**
 * Why two executions cannot be the same playback, whatever they write (V24). A SID is compared by its number, so another
 * address is found only here.
 */
export function hardwareMismatch(pair: RunPair): string | undefined {
  const { reference, candidate } = pair;
  if (reference.clock !== candidate.clock || reference.cyclesPerCall !== candidate.cyclesPerCall) return "clock or cycles per call differ";
  // An engine that is not a C64 names chips, not addresses.
  if (callTimed(pair) || pair.sidAddressesAssumed) return undefined;
  return reference.sidAddresses.some((address, i) => i < candidate.sidAddresses.length && candidate.sidAddresses[i] !== address)
    ? "SID addresses differ" : undefined;
}

/**
 * Two engines without a machine state have no recurrence. When the song of one side stopped at another call than the
 * other ended, the sides differ in length (V32), which the shorter horizon alone would hide. A run that did not stop
 * holds two passes of its loop, whose count of calls depends on how the loop is written, so two such runs do not differ.
 */
export function lengthDifference(pair: RunPair, limit = DEFAULT_LIMIT_CALLS): Divergence | undefined {
  const { reference, candidate, alignment } = pair;
  if (reference.timing !== "call" || candidate.timing !== "call" || reference.failure || candidate.failure) return undefined;
  const a = reference.calls, b = candidate.calls - alignment;
  const stopped = (run: Execution) => run.environment.songStopped === true;
  const shorter = Math.min(a, b);
  if (shorter >= limit || !(stopped(reference) || stopped(candidate))) return undefined;
  if (a === b && stopped(reference) === stopped(candidate)) return undefined;
  return divergence(pair, shorter + 1, "length", { reference: undefined, candidate: undefined });
}
