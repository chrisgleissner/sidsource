// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner

/** The interface of a native adapter (V51, V52): project bytes in, machine images of the editor's own player out. */

import type { InconclusiveReason, MachineImage, RestartWindow } from "../types.js";

export type PlayerIdentity = {
  name: string;
  version: string;
  /** SHA-256 of the player binary, of its source, or of the driver inside the project file. */
  sha256: string;
  /** Build settings, such as the relocation address. */
  options: Readonly<Record<string, string | number | boolean>>;
};

export type NativeSubtune = {
  image: MachineImage;
  /** Player calls before the first row sounds, from the player version and the start tempo. Never measured from the output (V33). */
  startupCalls: number;
  restartWindow: RestartWindow;
};

export type NativeProject = {
  player: PlayerIdentity;
  subtunes: readonly NativeSubtune[];
  /** Values that the project file does not define (V74). */
  assumptions: readonly { field: string; value: string | number; reason: string }[];
};

export type NativeFailure = { reason: InconclusiveReason; message: string };

export type NativeOptions = {
  /** Environment that names the third-party tools, normally `process.env`. */
  env: Readonly<Record<string, string | undefined>>;
  signal?: AbortSignal;
};

/** An adapter imports no SIDSource importer, exporter or tracker parser. It reports a missing tool as a failure and does not throw. */
export type NativeAdapter = {
  /** Format id as printed by `sidsource formats`. */
  format: string;
  load(project: Uint8Array, options: NativeOptions): Promise<NativeProject | NativeFailure>;
};
