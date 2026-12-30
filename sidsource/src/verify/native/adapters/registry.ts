// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner

/** One adapter per format id of `sidsource formats`; a new format is added here (and to `PROJECT_READERS`). */

import type { NativeAdapter } from "./adapter.js";
import { cheeseCutterAdapter } from "./cheesecutter.js";
import { furnaceAdapter, type FurnaceAdapter } from "./furnace.js";
import { goatTrackerAdapter } from "./goattracker.js";
import { sf2Adapter } from "./sf2.js";
import { sidWizardAdapter } from "./sidwizard.js";

/** Most adapters return machine images of a C64 player; Furnace has none and returns executions. */
export type RegisteredAdapter = NativeAdapter | FurnaceAdapter;

export const NATIVE_ADAPTERS: readonly RegisteredAdapter[] = [goatTrackerAdapter, sidWizardAdapter, cheeseCutterAdapter, sf2Adapter, furnaceAdapter];

export const findAdapter = (format: string, adapters: readonly RegisteredAdapter[] = NATIVE_ADAPTERS): RegisteredAdapter | undefined =>
  adapters.find((adapter) => adapter.format === format);
