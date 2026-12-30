// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner

/** Native verification of a conversion, specified in `doc/conversion-guarantees.md`. */

export type { NativeAdapter } from "./adapters/adapter.js";
export { findAdapter, NATIVE_ADAPTERS, type RegisteredAdapter } from "./adapters/registry.js";
export * from "./verifyConversion.js";
export * from "./report.js";
