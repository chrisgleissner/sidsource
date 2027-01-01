// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// The files behind a score, watched for `sidsource watch` and `sidsource live`. Their directories are watched, not the files,
// so that an editor which replaces a file by renaming another one over it keeps being followed.

import { realpathSync, statSync, watch, type FSWatcher } from "node:fs";
import { dirname, resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import { SidSourceOperationError } from "../cliCore.js";
import { libraryClosure, readImportEntries } from "../sidSourceLibs.js";

const BUN_POLL_MS = 100;

const signatureOf = (path: string): string => {
  try {
    const s = statSync(path);
    return `${s.mtimeMs}:${s.ctimeMs}:${s.size}:${s.ino}`;
  } catch {
    return "missing";
  }
};

/** Differs when a directory was removed and created again; undefined while there is none. */
const directoryOf = (path: string): string | undefined => {
  try {
    const s = statSync(path);
    return s.isDirectory() ? `${s.dev}:${s.ino}:${s.birthtimeMs}` : undefined;
  } catch {
    return undefined;
  }
};

/**
 * The directories to watch for `file`: its own and, behind a symbolic link, that of the target. While a directory is
 * missing, the nearest one above it that exists is watched instead, which reports its return.
 */
function directoriesOf(file: string): string[] {
  const files = [file];
  try { files.push(realpathSync(file)); } catch { /* missing */ }
  return files.map((f) => {
    let dir = dirname(f);
    while (directoryOf(dir) === undefined && dirname(dir) !== dir) dir = dirname(dir);
    return dir;
  });
}

/** The files named by the `imports` of a score, directly and through other libraries, as far as they can be read. */
export function libraryFiles(text: string, scorePath: string, allowDirs: readonly string[]): string[] {
  // Most scores import nothing, and then the text need not be parsed for it.
  if (!text.includes("imports")) return [];
  let raw: unknown;
  try { raw = (parseYaml(text) as { imports?: unknown } | null)?.imports; } catch { return []; }
  if (!Array.isArray(raw)) return [];
  const direct = raw.flatMap((entry: unknown) => {
    const from = (entry as { from?: unknown } | null)?.from;
    return typeof from === "string" ? [resolve(dirname(scorePath), from)] : [];
  });
  try {
    return [...direct, ...libraryClosure(scorePath, readImportEntries(raw), allowDirs).map((lib) => lib.file)];
  } catch {
    return direct;
  }
}

export interface FileWatch {
  /** Looks at the files now. */
  check(): void;
  /** Watches these files too. */
  follow(files: string[]): void;
  close(): void;
}

/** Calls `onChange` whenever `path` or a followed file changes. `onFail` hears of a directory that cannot be watched. */
export function watchFiles(path: string, onChange: () => void, onFail: (error: unknown) => void): FileWatch {
  const signatures = new Map<string, string>();
  const watchers = new Map<string, { watcher: FSWatcher; identity: string | undefined }>();
  let closed = false;

  /** True when a watched file differs from what was last seen. */
  const changed = (): boolean => {
    let any = false;
    for (const [watched, signature] of signatures) {
      const now = signatureOf(watched);
      if (now !== signature) {
        signatures.set(watched, now);
        any = true;
      }
    }
    return any;
  };

  const unwatch = (dir: string) => {
    watchers.get(dir)?.watcher.close();
    watchers.delete(dir);
  };

  /** Watches the directories of the followed files, also after one was removed and created again. */
  const refresh = () => {
    // The watcher of a removed directory reports nothing about its successor.
    for (const [dir, { identity }] of watchers) if (directoryOf(dir) !== identity) unwatch(dir);
    for (const dir of new Set([...signatures.keys()].flatMap(directoriesOf))) {
      if (watchers.has(dir)) continue;
      const identity = directoryOf(dir);
      try {
        // Every event of the directory leads to a look at the watched files only; other files are ignored that way.
        const watcher = watch(dir, check);
        watcher.on("error", (error) => {
          if (dir === dirname(path)) onFail(new SidSourceOperationError("input", `cannot watch ${dir}: ${error.message}`, { file: dir }));
          // The directory of a sample or library went away; the next look at the files watches it again.
          else unwatch(dir);
        });
        watchers.set(dir, { watcher, identity });
      } catch (error) {
        if (dir === dirname(path)) throw new SidSourceOperationError("input", `cannot watch ${dir}: ${(error as NodeJS.ErrnoException).code ?? (error as Error).message}`, { file: dir });
      }
    }
  };

  const check = () => {
    if (closed) return;
    try {
      refresh();
    } catch (error) {
      onFail(error);
      return;
    }
    if (changed()) onChange();
  };

  // Bun 1.3 reports no write to a file after another one was renamed over it, so there the files are looked at as well.
  const poll = process.versions.bun ? setInterval(check, BUN_POLL_MS) : undefined;

  return {
    check,
    follow(files) {
      for (const watched of files) if (!signatures.has(watched)) signatures.set(watched, signatureOf(watched));
      refresh();
    },
    close() {
      closed = true;
      clearInterval(poll);
      for (const { watcher } of watchers.values()) watcher.close();
    },
  };
}
