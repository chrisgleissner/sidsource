// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// Where the sound of `sidsource live` goes. An output says how many samples it holds that nobody has heard yet, so that
// only little sound is rendered ahead: that amount is part of the time until a change is heard.

import { performance } from "node:perf_hooks";
import { SidSourceOperationError } from "../../cliCore.js";
import { exitOf, outputTail, spawnTracked, stopChild } from "../children.js";
import { streamingWavHeader, type AudioPlayer } from "../local.js";

export interface LiveOutput {
  readonly detail: string;
  readonly sampleRate: number;
  /** Samples written and not heard yet; undefined while the output takes none. */
  pending(): number | undefined;
  /** Delay of the device behind the samples counted by pending(), in seconds. */
  readonly deviceDelay: number;
  /** How often the sound ran out. */
  readonly underruns: number;
  write(samples: Int16Array): void;
  close(): Promise<void>;
  /** Rejects when the output cannot go on. */
  readonly failed: Promise<never>;
  /** What a page shows; other outputs ignore it. */
  show?(status: object): void;
}

/** Longest time for which the position is estimated from the last report. */
const REPORT_SECONDS = 0.15;

/**
 * A program that plays a stream from its standard input. `paplay --verbose` reports the time it has played. Other
 * programs are assumed to play at the speed of the clock of this computer.
 */
export function openProgramOutput(player: AudioPlayer, sampleRate: number): LiveOutput {
  if (player.fileArgs) throw new SidSourceOperationError("engine_unavailable", `${player.name} plays files, not a stream; leave out --player to use the browser`);
  const reports = player.name === "paplay";
  const args = reports ? ["--raw", "--format=s16le", `--rate=${sampleRate}`, "--channels=1", "--latency-msec=30", "--verbose", "--client-name=sidsource live"] : player.args(sampleRate);
  const child = spawnTracked(player.command, args, { stdio: ["pipe", "ignore", "pipe"], env: { ...process.env, LC_ALL: "C" } });
  const tail = outputTail(child);
  let written = 0, begun = 0, underruns = 0, closed = false;
  let report: { samples: number; at: number } | undefined;
  let fail!: (error: unknown) => void;
  const failed = new Promise<never>((_, reject) => { fail = reject; });
  failed.catch(() => {});
  let rest = "";
  if (reports) child.stderr!.on("data", (data: Buffer) => {
    const lines = (rest + data.toString("latin1")).split(/[\r\n]/);
    rest = lines.pop()!.slice(-200);
    for (const line of lines) {
      const time = /Time: ([\d.]+) sec/.exec(line);
      if (time) report = { samples: Number(time[1]) * sampleRate, at: performance.now() };
      else if (/underrun/i.test(line)) underruns++;
    }
  });
  child.stdin!.on("error", () => {});
  void exitOf(child).then((exit) => {
    if (closed) return;
    const how = exit.error ? exit.error.message : exit.signal ? `ended by ${exit.signal}` : `exited with status ${exit.code}`;
    const said = tail().split(/[\r\n]+/).filter((line) => line && !/^Time:/.test(line)).pop();
    fail(new SidSourceOperationError("engine_unavailable", `audio player ${player.name} ${how}${said ? `: ${said}` : ""}`));
  });
  if (player.input === "wav") child.stdin!.write(streamingWavHeader(sampleRate));
  return {
    detail: player.name, sampleRate, deviceDelay: 0, failed,
    get underruns() { return underruns; },
    pending() {
      const now = performance.now();
      if (!begun) return 0;
      const played = report ? report.samples + Math.min(REPORT_SECONDS, (now - report.at) / 1000) * sampleRate : (now - begun) / 1000 * sampleRate;
      return Math.max(0, written - played);
    },
    write(samples) {
      begun ||= performance.now();
      written += samples.length;
      child.stdin!.write(Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength));
    },
    async close() {
      closed = true;
      await stopChild(child);
    },
  };
}
