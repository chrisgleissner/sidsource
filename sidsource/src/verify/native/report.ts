// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner

/** The verification report of section 9 of `doc/conversion-guarantees.md`, as JSON and as text. */

import type { Loss } from "../../interchange/loss.js";
import type { ProjectResult, BinaryResult } from "./project/compare.js";
import type { InconclusiveReason, MusicalResult, RegisterLevel, RegisterResult, Status, SubtuneSummary } from "./types.js";

export const GUARANTEES = ["binary", "project", "musical", "register", "audio", "perceptual"] as const;
export type Guarantee = (typeof GUARANTEES)[number];

export type Requirement = { guarantee: Guarantee; level?: RegisterLevel };

export const requirementName = (r: Requirement): string => (r.level ? `${r.guarantee}:${r.level}` : r.guarantee);

export type CheckHead = { status: Status; reason?: InconclusiveReason; message?: string };

export type AudioResult = CheckHead & {
  /** Samples of the reference renders compared. */
  compared?: number;
  /** The first sample that differs; a value is absent beyond the end of a render. */
  firstDifference?: { subtune: number; sample: number; seconds: number; expected?: number; observed?: number };
};

export type PerceptualResult = CheckHead & {
  approximate: true;
  /** Windows of the A1 comparison. */
  compared?: number;
  badWindows?: number;
  rulesSha256?: string;
};

export type Guarantees = {
  binary: CheckHead | BinaryResult;
  project: CheckHead | Omit<ProjectResult, "classifications">;
  musical: CheckHead | Omit<MusicalResult, "subtunes">;
  register: CheckHead | Omit<RegisterResult, "subtunes">;
  audio: AudioResult;
  perceptual: PerceptualResult;
};

export type Verdict = Status;

export type VerificationReport = {
  schema: "sidsource.verification/1";
  verdict: Verdict;
  required: string[];
  source: { file: string; format: string; sha256: string };
  output: { file: string; format: string; sha256: string; written: boolean };
  guarantees: Guarantees;
  subtunes: SubtuneSummary[];
  losses: Loss[];
  environment: Record<string, unknown>;
  /** Present with `--explain`. */
  explain?: Explanation;
};

export type Explanation = {
  /** Why no element is classified, when `features` is empty. */
  message?: string;
  features: { element: string; classification: string; candidate?: string }[];
};

/** The report as bytes: the same content gives the same bytes (V72). */
export const reportJson = (report: VerificationReport): string => `${JSON.stringify(report, null, 2)}\n`;

/** The verdict, the required guarantees and the status of each check, with the register level reached (V60). */
export function summaryLine(report: VerificationReport): string {
  const checks = GUARANTEES.map((name) => {
    const check = report.guarantees[name];
    if (check.status === "NOT_RUN") return undefined;
    const level = name === "register" && "level" in check ? ` (level ${check.level})` : "";
    return `${name} ${check.status}${check.reason ? ` [${check.reason}]` : ""}${level}${name === "perceptual" ? " (approximate)" : ""}`;
  }).filter(Boolean);
  const required = report.required.length ? ` (required: ${report.required.join(", ")})` : " (nothing required)";
  return `verification: ${report.verdict}${required}; ${checks.join(", ") || "no check ran"}`;
}

const flat = (value: unknown): boolean => typeof value !== "object" || value === null;

function lines(value: unknown, indent: string): string[] {
  if (flat(value)) return [`${indent}${String(value)}`];
  const entries: [string, unknown][] = Array.isArray(value) ? value.map((v) => ["-", v]) : Object.entries(value as object);
  return entries.flatMap(([key, v]) => {
    const label = Array.isArray(value) ? "-" : `${key}:`;
    if (flat(v)) return [`${indent}${label} ${String(v)}`];
    if (!Object.keys(v as object).length) return [`${indent}${label} none`];
    // A record of plain values takes one line.
    if (Array.isArray(v) && v.every(flat)) return [`${indent}${label} ${v.join(", ")}`];
    if (!Array.isArray(v) && Object.values(v as object).every(flat)) return [`${indent}${label} ${Object.entries(v as object).map(([k, x]) => `${k} ${String(x)}`).join(", ")}`];
    return [`${indent}${label}`, ...lines(v, `${indent}  `)];
  });
}

/** The readable report. It prints every field of the JSON report (V73). */
export function renderReport(report: VerificationReport): string {
  return `${[summaryLine(report), ...lines(report, "  ")].join("\n")}\n`;
}
