// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner

/** Running a third-party tool of an adapter: hashes of its files, a time limit and a private temporary directory. */

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import type { InconclusiveReason } from "../types.js";
import type { NativeFailure, NativeOptions } from "./adapter.js";

export const TOOL_TIMEOUT_MS = 60_000;

export class AdapterError extends Error {
  constructor(readonly reason: InconclusiveReason, message: string) { super(message); }
}

/** Turns an AdapterError into the failure that `load` returns. Any other error is an internal error (V50). */
export function failureOf(error: unknown): NativeFailure {
  if (error instanceof AdapterError) return { reason: error.reason, message: error.message };
  throw error;
}

export const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

/** One SHA-256 over the names and contents of `files`, relative to `root`, in the order given. */
export async function hashFiles(root: string, files: readonly string[]): Promise<string> {
  const lines: string[] = [];
  for (const file of files) lines.push(`${sha256(await readToolFile(path.join(root, file)))}  ${file}\n`);
  return sha256(Buffer.from(lines.join("")));
}

export async function readToolFile(file: string): Promise<Buffer> {
  try {
    return await fs.readFile(file);
  } catch {
    throw new AdapterError("player-unavailable", `${file} cannot be read`);
  }
}

export async function withTempDir<T>(use: (dir: string) => Promise<T>): Promise<T> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sidsource-adapter-"));
  try {
    return await use(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

export function runTool(file: string, args: readonly string[], cwd: string, env: Record<string, string>, options: NativeOptions): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(file, [...args], { cwd, env, timeout: TOOL_TIMEOUT_MS, killSignal: "SIGKILL", maxBuffer: 16 * 1024 * 1024, signal: options.signal }, (error, stdout, stderr) => {
      if (!error) return resolve();
      const name = path.basename(file);
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOENT") reject(new AdapterError("player-unavailable", `${name} is not installed`));
      else if (error.killed || error.name === "AbortError") reject(new AdapterError("timeout", `${name} did not finish`));
      else reject(new AdapterError("player-failed", `${name} failed: ${`${stdout}${stderr}`.trim().slice(-500) || error.message}`));
    });
  });
}
