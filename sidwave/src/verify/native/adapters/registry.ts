// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner

/** One adapter per format id of `sidwave formats`; a new format is added here (and to `PROJECT_READERS`). */

import type { NativeAdapter } from "./adapter.js";
import { cheeseCutterAdapter } from "./cheesecutter.js";
import { goatTrackerAdapter } from "./goattracker.js";
import { sf2Adapter } from "./sf2.js";
import { sidWizardAdapter } from "./sidwizard.js";

export const NATIVE_ADAPTERS: readonly NativeAdapter[] = [goatTrackerAdapter, sidWizardAdapter, cheeseCutterAdapter, sf2Adapter];

export const findAdapter = (format: string, adapters: readonly NativeAdapter[] = NATIVE_ADAPTERS): NativeAdapter | undefined =>
  adapters.find((adapter) => adapter.format === format);
