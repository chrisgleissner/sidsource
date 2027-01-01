// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// `sidsource live`. Arguments and output only; the work is done by the functions of play/live/.

import { EXIT_OK, SidSourceOperationError, UsageError, envelope, type CliIo } from "./cliCore.js";
import { last, parseFlags, parseInteger, plainMessage, splitList } from "./cliAuthoring.js";
import { checkValues, clock, oneOf, report, stopSignal, watchedFormat } from "./cliPlay.js";
import { importLine } from "./interchange/lazyScore.js";
import { isAdvice } from "./sidSourceLint.js";
import { findAudioPlayer, findOnPath } from "./play/local.js";
import { playLive, type LiveEvent } from "./play/live/live.js";
import { openProgramOutput, type LiveOutput } from "./play/live/output.js";
import { openBrowser, openPageOutput, type PageOutput } from "./play/live/page.js";

export const LIVE_HELP = `sidsource live: play a score and hear every save at once, at the same bar and beat

Usage:
  sidsource live <score|tracker file> [options]

A tracker file, or any other file that "sidsource convert" reads except a SID file, is imported into SIDSource text at
every save, and what sounds is SIDSource's playback of that text. Each import is reported on standard error with its
losses. A file that cannot be read at the start ends the command.

The score plays in a loop. When you save it, the new version takes over within a fraction of a second, at the bar and
beat that is playing, also after a change of the tempo. The sound does not stop in between, and a held note sounds on.
An invalid version is reported with file:line:column while the last valid one keeps playing. The samples that the score
reads and the libraries it imports are watched too. Ctrl-C ends the command.

Sound:
  On Linux the sound goes to paplay when it is installed. On macOS, on Windows and without paplay, a page opens in the
  default browser; click "Start the sound" once and keep the page open. It is served by this command on 127.0.0.1 only.
      --browser              Use the page also where paplay is installed.
      --no-open              Print the address of the page, but do not open it.
      --port <n>             Port of the page (default: a free one). Uses the page, as --browser does.
      --player <name|path>   Use this player instead (or SIDSOURCE_PLAYER): paplay, pw-play, aplay, ffplay, mpv or play.
                             Only paplay reports how far it has played; the others may react later.
      --model 6581|8580          Force the SID model.
      --engine residfp|sidlite   Emulation (default residfp; sidlite needs less CPU).
      --rate <hz>                Sample rate (default 44100).

What is played:
  --song <n>                 Song of a score with songs, 1 is the first.
  --solo <v>,...             Only these voices (ids or names).
  --mute <v>,...             All voices but these.
  --from-bar <n>             Start at bar <n>.
  --loop-section <name>      One section of the timeline (a name, or its position, 1 is the first) in a loop.
  --no-loop                  Play once. A score with "end" always plays once; the next save starts it again.
  --allow-dir <dir>          Allow "file:" samples and library files below <dir>. May be repeated.

  --json                     One JSON object per line for every event (listening, playing, checked, error, missing,
                             finished), then a final result object. For editors and tools.
  -h, --help                 Show this text.

Digi samples and sampler voices are not heard; the SID voices are. For another target than this computer, use
"sidsource watch", which starts the tune again on every save.

Examples:
  sidsource live song.yaml
  sidsource live song.yaml --loop-section chorus
  sidsource live song.yaml --from-bar 17 --solo 1,2
  sidsource live song.yaml --browser

Exit codes: 0 stopped with Ctrl-C; 2 usage; 3 the score cannot be read; 4 no sound output or no sound engine.
`;

function lines(file: string, event: Exclude<LiveEvent, { type: "imported" }>): string {
  const place = (line?: number, column?: number) => (line === undefined ? file : `${file}:${line}:${column}`);
  switch (event.type) {
    case "playing": return [
      `[${clock()}] ${event.latencyMs === undefined ? "playing" : "updated"}: ${event.title}, bar ${event.bar}, beat ${Math.floor(event.beat) + 1}`
        + (event.latencyMs === undefined ? "" : ` (heard ${event.latencyMs} ms after the save)`),
      ...event.notes.map((note) => `  note: ${note}`),
    ].join("\n");
    case "checked": return event.findings.filter((f) => !isAdvice(f.code))
      .map((f) => `  ${place(f.line, f.column)}: ${f.code}: ${f.message} (${f.count > 1 ? `${f.count} times, first at ` : "at "}${f.first})`).join("\n");
    case "error": {
      const text = plainMessage(event.message);
      const at = /^(\d+):(\d+): /.exec(text);
      return `[${clock()}] error ${at ? `${file}:${at[1]}:${at[2]}` : place(event.line, event.column)}: ${text.slice(at?.[0].length ?? 0)}${event.keptPlaying ? " (the last valid version keeps playing)" : ""}`;
    }
    case "missing": return `[${clock()}] ${event.file} is missing; waiting for it to return`;
    case "finished": return `[${clock()}] finished; save the score to play it again`;
  }
}

/** `sidsource live`. `args` excludes the command name. */
export function runLiveCli(args: string[], io: CliIo): Promise<number> {
  return report("live", args, io, async () => {
    const p = parseFlags(args, {
      value: ["--player", "--model", "--engine", "--rate", "--port", "--song", "--solo", "--mute", "--from-bar", "--loop-section", "--allow-dir"],
      bool: ["--no-loop", "--browser", "--no-open"],
    });
    if (p.help) { io.out(LIVE_HELP); return EXIT_OK; }
    if (p.positional.length !== 1) throw new UsageError("live needs exactly one score file");
    checkValues(p);
    const file = p.positional[0]!;
    const list = (flag: string) => (p.values.get(flag) ?? []).flatMap(splitList);
    const number = (flag: string) => (p.values.has(flag) ? parseInteger(flag, last(p, flag)!, 1) : undefined);
    for (const [one, other] of [["--solo", "--mute"], ["--from-bar", "--loop-section"], ["--loop-section", "--no-loop"], ["--player", "--browser"], ["--player", "--port"]] as const) {
      const given = (flag: string) => p.values.has(flag) || p.flags.has(flag);
      if (given(one) && given(other)) throw new UsageError(`use ${one} or ${other}, not both`);
    }
    for (const flag of ["--solo", "--mute"]) if (p.values.has(flag) && list(flag).length === 0) throw new UsageError(`${flag} needs voice ids separated by commas, for example 1,3`);
    const song = number("--song"), fromBar = number("--from-bar"), loopSection = last(p, "--loop-section");
    const model = p.values.has("--model") ? oneOf("--model", last(p, "--model")!, ["6581", "8580"] as const) : undefined;
    const emulation = p.values.has("--engine") ? oneOf("--engine", last(p, "--engine")!, ["residfp", "sidlite"] as const) : undefined;
    const rate = p.values.has("--rate") ? parseInteger("--rate", last(p, "--rate")!, 8000, 96_000) : 44_100;
    const port = p.values.has("--port") ? parseInteger("--port", last(p, "--port")!, 1, 65_535) : 0;
    const format = await watchedFormat(io, "live", file, song);

    const say = (event: object, text: string) => (p.json ? io.out(`${JSON.stringify(event)}\n`) : io.err(`${text}\n`));
    const page = async (): Promise<PageOutput> => {
      const output = await openPageOutput(rate, port);
      say({ type: "listening", output: "browser", url: output.url }, `playing ${file} in the browser: ${output.url}\nClick "Start the sound" there once and keep the page open. Ctrl-C stops.`);
      if (!p.flags.has("--no-open")) openBrowser(output.url);
      return output;
    };
    // Only the page has a port, so --port asks for the page.
    const browser = p.flags.has("--browser") || p.values.has("--port");
    const wanted = last(p, "--player") ?? (browser ? undefined : process.env.SIDSOURCE_PLAYER || process.env.SIDWAVE_PLAYER || undefined);
    const own = wanted === undefined && !browser && process.platform === "linux" && findOnPath("paplay") !== undefined;
    const program = (name: string): LiveOutput => {
      const output = openProgramOutput(findAudioPlayer(name, { cwd: io.cwd }), rate);
      say({ type: "listening", output: output.detail }, `playing ${file} through ${output.detail}. Save the score to hear a change; Ctrl-C stops.`);
      return output;
    };
    const stop = stopSignal(io);
    const run = async (output: LiveOutput) => {
      try {
        return await playLive({
          file, ...(format ? { from: format } : {}), cwd: io.cwd, allowDirs: p.values.get("--allow-dir") ?? [], output, signal: stop.signal, loop: !p.flags.has("--no-loop"),
          ...(song === undefined ? {} : { song }), ...(fromBar === undefined ? {} : { fromBar }), ...(loopSection === undefined ? {} : { loopSection }),
          ...(p.values.has("--solo") ? { solo: list("--solo") } : {}), ...(p.values.has("--mute") ? { mute: list("--mute") } : {}),
          ...(model ? { model } : {}), ...(emulation ? { emulation } : {}),
          onEvent: (event) => {
            if (event.type === "imported") io.err(`${importLine(event.record)}\n`);
            const text = p.json ? JSON.stringify(event) : event.type === "imported" ? "" : lines(file, event);
            if (text) io.out(`${text}\n`);
          },
        });
      } finally {
        await output.close();
      }
    };
    try {
      let summary;
      try {
        summary = await run(wanted === undefined && !own ? await page() : program(wanted ?? "paplay"));
      } catch (error) {
        // paplay without a sound server, for example over SSH: the page may still work.
        if (!own || !(error instanceof SidSourceOperationError) || !error.message.startsWith("audio player")) throw error;
        io.err(`${error.message}; using the browser instead\n`);
        summary = await run(await page());
      }
      if (p.json) io.out(`${JSON.stringify(envelope("live", true, { result: { file, ...summary } }))}\n`);
      return EXIT_OK;
    } finally {
      stop.release();
    }
  });
}
