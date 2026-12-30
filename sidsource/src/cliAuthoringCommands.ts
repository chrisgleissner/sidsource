// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.

import type { CliIo } from "./cliCore.js";
import { runCheckCli } from "./cliCheck.js";
import { runDiffCli } from "./cliDiff.js";
import { runFormatCli } from "./cliFormat.js";
import { runGenerateCli } from "./cliGenerate.js";
import { runMergeCli } from "./cliMerge.js";
import { runTransformCli } from "./cliTransform.js";

/** The authoring commands. Each one has its own file, its own --help and reports errors itself. */
export const AUTHORING_COMMANDS: Record<string, (args: string[], io: CliIo) => number | Promise<number>> = {
  check: runCheckCli,
  transform: runTransformCli,
  format: runFormatCli,
  diff: runDiffCli,
  merge: runMergeCli,
  generate: runGenerateCli,
};
