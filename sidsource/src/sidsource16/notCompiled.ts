// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// SIDSource 1.6: the shared check of the seam stubs.

import { SIDSOURCE16_CONSTRUCTS, SidSourceValidationError, type ParsedSidSource, type SidSource16Feature } from "../sidsource.js";

/**
 * Throws `SidSourceValidationError(path, "<construct> is not compiled yet")` for the first of `owned` that the document
 * uses (in the order given), with the path of its first use. Returns when the document uses none of them.
 */
export function rejectUncompiled(doc: Pick<ParsedSidSource, "features16">, owned: readonly SidSource16Feature[]): void {
  for (const feature of owned) {
    const path = doc.features16?.[feature];
    if (path !== undefined) throw new SidSourceValidationError(path, `${SIDSOURCE16_CONSTRUCTS[feature]} is not compiled yet`);
  }
}
