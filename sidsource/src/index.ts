// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.

export * from "./sidsource.js";
export * from "./sidSourceCompiler.js";
export * from "./sidSourceGame.js";
export * from "./sidSourceDigi.js";
export * from "./sidSourcePcm.js";
export * from "./sidSourceSampler.js";
export * from "./sidSourceSamplerMix.js";
export * from "./sidSourceForm.js";
export * from "./sidSourceFilterModel.js";
export * from "./sidSourceLint.js";
export * from "./sidSourceExamples.js";
export * from "./sidSourceOps.js";
export * from "./sidSourceLibs.js";
export * from "./sidFile.js";
export * from "./sidV5.js";
export * from "./songlengths.js";
export * from "./hvscIndex.js";
export * from "./audio/generateSidSource.js";
export * from "./compose/index.js";
export * from "./audio/sidSourceReference.js";
export * from "./audio/sidSourceSimilarity.js";
export * from "./audio/sidSourceFidelity.js";
export * from "./audio/sidSourceQuality.js";
export * from "./sidSourceTools.js";
export { classifyError, SidSourceOperationError, EXIT_CODES, type ErrorCategory, type ErrorReport } from "./cliCore.js";
export { convert, detectFormat, listFormats, type ConvertOptions, type ConvertResult, type Detection, type FormatInfo, type Loss } from "./interchange/index.js";
export { loadScore, type ImportRecord, type LoadedScore, type ScoreInputOptions } from "./interchange/scoreInput.js";
