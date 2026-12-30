// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// The package subpath sidsource/replica: whether two SID programs can be told apart by ear, and where they differ.
export { REPLICA_SCHEMA, formatReplica, judgeReplica, type DifferenceGroup, type ReplicaInput, type ReplicaOptions, type ReplicaReport, type ReplicaResult, type ReplicaVerdict, type ScorePlace } from "./replica.js";
export type { Difference, DifferenceClass } from "./differences.js";
export { abxPage, evaluateAbxResults, guessingProbability, type AbxEvaluation, type AbxExcerpt, type AbxSavedResult } from "./abx.js";
export { HEARING_RATE } from "./hearing.js";
