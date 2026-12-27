// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner

import type { RestartWindow } from "../types.js";

/**
 * The window of the instrument of a gate-on (V21). The instrument is identified by its envelope; of several instruments
 * with that envelope the shortest window applies, and a gate-on with no matching instrument has none.
 */
export function restartWindowByEnvelope(instruments: readonly { ad: number; sr: number; calls: number }[]): RestartWindow {
  return (gateOn) => {
    const matching = instruments.filter((i) => i.ad === gateOn.attackDecay && i.sr === gateOn.sustainRelease);
    return matching.length ? Math.min(...matching.map((i) => i.calls)) : 0;
  };
}
