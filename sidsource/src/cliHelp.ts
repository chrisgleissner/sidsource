// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// The top help of the command line and the help of the commands that do not keep their own.

/** At most 35 lines of at most 90 characters. */
export const HELP = `SIDSource: write C64 SID music as text, play it and build PRG and SID files.

Usage: sidsource <command> [options]     "sidsource <command> --help" explains a command.

Start here:
  sidsource examples arp_ballad -o .    write an example score
  sidsource play arp_ballad.yaml        hear it
  sidsource live arp_ballad.yaml        edit it while it plays ("watch" restarts it)

Write    generate new score             complete continue, harmonise, accompany
         transform transpose, retime    format tidy the text
         diff compare two scores        merge three-way merge
Check    validate syntax, lint, and enforce build limits
Build    compile PRG, SID, game player  render WAV file or stems
         retarget other clock or chip   lock pin library versions
         bundle score with libraries
Convert  convert between formats        formats list them        info identify a file
         import to a score              export from a score      reconstruct from a SID
Study    analyze key, form, motifs      compare two tunes        verify same sound?
         replica audible differences    trace register writes    isolate one voice
         preserve archive a tune        extract-instruments to a library
SID      sid headers and players        songlengths durations    stil tune notes

A command that takes a score also takes a tracker file (sidsource formats lists them).
Options: -h, --help   -V, --version   --json (machine-readable result, for most commands)
Exit codes: 0 ok, 1 check failed, 2 usage, 3 bad input, 4 no engine or player,
            5 limit or abort, 70 internal error.
`;

const JSON_NOTE = `With --json the output is { "ok", "command", "result" }, or { "ok": false, "command",
"error": { "category", "message", "details" } }.`;

/** For the help of every command that takes a score. */
const IMPORTS = `<score> or <file> may be a tracker, MIDI or other file that "convert" reads: it is imported
into SIDSource text first, and one line on standard error names the losses (--json: all).`;

const ALLOW_DIR = `  --allow-dir <dir>   Allow "file:" samples and imported libraries below <dir>; may be repeated.
                      Samples must otherwise lie below the current directory.`;

const exits = (text: string): string => `${JSON_NOTE}\nExit codes: ${text}\n`;

const RUN_OPTIONS = `  --song <n>          Song, 1 is the first.
  --seconds <s>       Length to run.
  --max-seconds <s>, --max-records <n>, --max-bytes <n>   Limits (bytes: input and output size).
  --roms <dir>        kernal.rom, basic.rom and chargen.rom.
  --model 6581|8580, --clock PAL|NTSC    Force the machine.
  --songlengths <file>, --a1-rules <file>
  --progress          Progress on standard error. Ctrl-C aborts with exit code 5.`;

/** Help of the commands without a help text of their own. */
export const COMMAND_HELP: Record<string, string> = {
  validate: `sidsource validate <file> [--json] [--allow-dir <dir>]

${IMPORTS}

Parse a score and report the first error with its path.

${ALLOW_DIR}

Example:
  sidsource validate song.yaml

${exits("0 valid, 2 usage, 3 invalid or unreadable.")}`,

  compile: `sidsource compile <file> [-o <out>] [--format prg|sid] [options]
sidsource compile <file> --target game --origin <addr> [options]

${IMPORTS}

Write a PRG (default) or PSID file. <out> defaults to the input name with .prg or .sid; "-o -"
writes to standard output. A -o name ending in .sid selects PSID.

  --loop, --no-loop   Override whether the tune repeats.
  --song <n>          Song that plays first, 0-based (default 0).
  --no-sampler        Leave out the Ultimate Audio sampler voices.
${ALLOW_DIR}
SID output:
  --sid-version <v>   4 (up to 3 SIDs), 5 (up to 10) or auto (5 only when needed).
  --sid-model <m>     Version 5: 6581 or 8580 for all SIDs.
  --sid-pan <layout>[/<mode>]  Version 5 stereo: standard, lcr, center-first or centered;
                      direct, reverse, group or spread.
  --sid-layout <0-6>  Version 5 SID address layout.
  --strict            Fail instead of leaving out what the file cannot hold.

Player for a game or demo (--target game; no BASIC stub, IRQ or KERNAL use):
  --origin <addr>     Load address (required); 0x1000, $1000 or decimal.
  --data-origin <a>   Place the data separately (<out>.data.bin).
  --zp <addr>         Zero page pointers (default $FB).
  --symbols <list>    64tass, acme, kickass, ca65, vice, json: one symbol file each.
  --symbols-all       Also export internal labels (sidsource_int_<label>).
  --format bin|sid|asm    asm writes one include file, in the syntax of --asm.
  --asm 64tass|acme|kickass|ca65
  --no-measure        Do not measure the cycles per play call.
  --max-cycles <n>    Exit 5 and write nothing when a play call takes longer.
  --reloc             Also write <out>.reloc.json for moving by whole pages.

Examples:
  sidsource compile song.yaml -o song.sid
  sidsource compile song.yaml --target game --origin '$C000' --symbols 64tass

${exits("0 written, 2 usage, 3 invalid input, 5 limit.")}`,

  lint: `sidsource lint <file> [--loop|--no-loop] [--strict] [--json] [--allow-dir <dir>]

${IMPORTS}

List likely musical problems of a score.

  --strict            Exit 1 when a finding is more than a note.
  --loop, --no-loop   Check the score as if it did or did not repeat.
${ALLOW_DIR}

Example:
  sidsource lint song.yaml --strict

${exits("0 ok, 1 --strict found a problem, 3 invalid score.")}`,

  lock: `sidsource lock <score> [-o <out>] [--json] [--allow-dir <dir>]

Write the sha256 of each imported library into the score, after checking the version ranges.
The score is changed in place; -o names another file and "-o -" prints it.

${ALLOW_DIR}

Example:
  sidsource lock song.yaml

${exits("0 written, 2 usage, 3 invalid input.")}`,

  bundle: `sidsource bundle <score> -o <dir> [--force] [--json] [--allow-dir <dir>]

Copy a score and every library it needs into <dir> (libs/ and bundle.json with hashes and
licences). The bundle compiles offline to the same bytes. "file:" samples go to samples/;
compile the bundle from inside its directory.

  --force             Write into a directory that is not empty.
${ALLOW_DIR}

Example:
  sidsource bundle song.yaml -o song-bundle

${exits("0 written, 2 usage, 3 invalid input.")}`,

  examples: `sidsource examples [<name>] [-o <dir>] [--force] [--json]

List the example scores. With a name, print the score or write <name>.yaml into -o <dir>.

  --force             Overwrite an existing file.

Examples:
  sidsource examples
  sidsource examples arp_ballad -o .

${exits("0 ok, 2 usage, 3 the file cannot be written.")}`,

  verify: `sidsource verify <reference.sid|score> <candidate.sid|score> [options]

A tracker file is not taken: "sidsource convert <file> <output> --verify-native" checks a
conversion in the players of the editors.

Compare two tunes. Levels, strongest first: T0 identical register writes per player call,
T1 the same within --tolerance-cycles, A0 identical SIDLite audio, A1 calibrated audio
comparison on reSIDfp.

  --level T0|T1|A0|A1     Weakest level that passes (default A1).
  --tolerance-cycles <n>  For T1.
  --align-calls <n>       Delay the candidate by n player calls before A1 (default 0).
${RUN_OPTIONS}

Example:
  sidsource verify tune.sid song.yaml --level T1

${exits("0 passed, 1 no level up to the requested one passed, 2 usage, 3 bad input.")}`,

  render: `sidsource render <file.sid|score> [-o <out.wav>] [options]
sidsource render <score> --stems [-o <dir>] [options]

${IMPORTS}

Write 16-bit WAV (default <name>.wav, "-o -" for standard output). Sampler voices make it
stereo. --stems writes the mix, one file per voice and a manifest (default <name>-stems).

  --rate <hz>             Also --sample-rate (default 48000).
  --engine residfp|sidlite    Also --emulation (default residfp).
  --channels 1|2
  --fm-chip YM3812|YM3526 FM chip of a .sid that uses an SFX Sound Expander or FM-YAM (default YM3812).
  --force                 Overwrite stems.
  --no-sampler            SID voices only.
  --sampler-gain <dB>     Added to the calibrated sampler level (default 0).
  --sampler-volume <0-30> Firmware mixer index (default 24, 0 dB).
  --sampler-pan <l,r>     Firmware pan indexes (default 5,5; 2,8 is Left 3, Right 3).
${RUN_OPTIONS}

Example:
  sidsource render song.yaml -o song.wav

${exits("0 written, 2 usage, 3 bad input, 4 no engine, 5 limit.")}`,

  trace: `sidsource trace <file.sid|score> [-o <out>] [--format csv|jsonl] [options]

${IMPORTS}

Write every SID register write (sid,address,value,cycle).

${RUN_OPTIONS}

Example:
  sidsource trace song.yaml --seconds 10 -o writes.csv

${exits("0 written, 2 usage, 3 bad input, 4 no engine, 5 limit.")}`,

  analyze: `sidsource analyze <file.sid|score> [--song <n>] [--seconds <s>] [--songlengths <file>] [--json]

${IMPORTS}

Report key, metre, form, motifs, voice use, techniques and resources. Each fact is marked
observed or inferred. The length is --seconds, else the Songlengths entry, else 30 s.

Example:
  sidsource analyze tune.sid --seconds 60

${exits("0 ok, 2 usage, 3 bad input, 4 no engine.")}`,

  compare: `sidsource compare <a> <b> [--song <n>] [--seconds <s>] [--level T0|T1|A0|A1] [--no-ladder] [--json]

${IMPORTS}

Compare two scores or SID tunes: register writes per voice and class, the levels of
"sidsource verify" (--no-ladder leaves them out) and, for two scores, what differs in the text.

Example:
  sidsource compare tune.sid song.yaml

${exits("0 same register writes, 1 they differ, 2 usage, 3 bad input.")}`,

  replica: `sidsource replica <original.sid> <score.yaml|replica.sid> [options]
sidsource replica --corpus <tunes.json> [options]

${IMPORTS}

Judge whether a score can be told apart from the original tune: identical, transparent or
audible (100 means nothing is audible). Differences are grouped by cause and placed by bar.

  --song <n>, --seconds <s>, --engine residfp|sidlite
  --registers-only    Skip the sound; about three times faster.
  --report <file>     Full report as JSON.
  --abx <dir>         Blind listening test of the worst moments (excerpts of both tunes).
  --corpus <file>     JSON list of { "id", "sid", "score", "song"?, "seconds"? }.
  --jobs <n>          Processes for --corpus.
  --ledger <file>     Append one line per tune with the change since its last run.
  --reconstruct       First write each "score" again with "reconstruct --audible".
  --allow-dir <dir>, --force, --json

Example:
  sidsource replica tune.sid song.yaml

${exits("0 nothing audible, 1 audible, 2 usage, 3 bad input.")}`,

  isolate: `sidsource isolate <file.sid> --voice <n> [--mute] [-o <out.wav> [--force]] [options]

Write a WAV with one voice (numbered from 1 over all SIDs), or with --mute all others.
The tune is reconstructed first; the result says whether that was exact.

  --song <n>, --seconds <s>, --json

Example:
  sidsource isolate tune.sid --voice 2 -o bass.wav

${exits("0 written, 2 usage, 3 bad input, 4 no engine.")}`,

  preserve: `sidsource preserve <file.sid> [-o <dir>] [options]
sidsource preserve --verify <dir> [--json]

Write an archive of a tune into an empty directory: score, checksums, verdict and rights.

  --song <n>, --seconds <s>, --json
  --include-original --rights-permitted    Also store the SID file.
  --stil <STIL.txt> --stil-path <path>     Add the STIL entry.
  --verify            Recompile an archive offline and check every hash.

Example:
  sidsource preserve tune.sid -o tune-archive

${exits("0 exact or all checks pass, 1 not (the archive is still written), 2 usage, 3 bad input.")}`,

  "extract-instruments": `sidsource extract-instruments <file.sid|score> [-o <library.yaml> [--force]] [options]

${IMPORTS}

Write the instruments of a score or SID tune as a SIDSource library (to standard output
without -o).

  --name <n>, --licence <spdx>, --author <a>, --song <n>, --seconds <s>, --json

Example:
  sidsource extract-instruments tune.sid -o tune-instruments.yaml

${exits("0 written, 2 usage, 3 bad input, 4 no engine.")}`,

  reconstruct: `sidsource reconstruct <file.sid> [--song <n>] [--seconds <s>] [--audible] [-o <score.yaml>] [--json]
sidsource reconstruct <trace> [--from vice-dump|siddump] [--clock PAL|NTSC] [--title <text>] [...]

Recover a score from a SID tune or a register trace and compare the two call by call.
The score goes to -o or standard output.

  --song <n>          PSID subtune, 1 is the first.
  --seconds <s>       Length (default 180).
  --audible           Aim at the same sound instead of the same calls; check with "replica".
  --force             Overwrite the output of a trace.

Examples:
  sidsource reconstruct tune.sid -o tune.yaml
  sidsource reconstruct run.dump -o tune.yaml

${exits("0 exact, 1 differences remain, 2 usage, 3 bad input, 4 no engine.")}`,

  export: `sidsource export <score> [-o <out>] [--format <format>] [options]

${IMPORTS}

Write a score in another format and list what that format cannot hold. --format is one of
events, midi, musicxml, goattracker, furnace, cheesecutter, sf2, vice-dump, swm, swi; else it
follows from the -o name (default events: JSON).

  --song <n>          Song of the score.
  --ppq <n>, --bend   MIDI and events resolution; MIDI pitch bend.
  --seconds <s>       Length of a vice-dump.
  --pattern-rows 16|32|64              SID-Wizard module.
  --instrument <name|n>                SID-Wizard instrument (swi).
  --driver <file>     Required for cheesecutter (a .ct file or the player binary) and sf2
                      (an .sf2 file or a driver 11 PRG); SIDSource ships neither.
  --allow-dir <dir>, --json

Examples:
  sidsource export song.yaml -o song.mid
  sidsource export song.yaml --driver sf2driver11_05.prg -o song.sf2

${exits("0 written, 2 usage, 3 invalid input, 4 no engine, 5 limit.")}`,

  import: `sidsource import <file> [-o <score.yaml>] [options]

Read a tracker or notation file into a score (default <name>.yaml). The format is detected:
midi, musicxml, goattracker, furnace, cheesecutter, sf2, mod, jch, swm, swi, and sid or prg
(a tune packed by GoatTracker 2 or SID Factory II, or saved by SID-Maker; "convert" also traces other .sid files).

  --format <format>   Skip detection.
  --force             Overwrite the score.
  --report <file>|-   Full report as JSON.
  --title <text>, --mode PAL|NTSC, --no-validate, --allow-dir <dir>, --json
MIDI, MusicXML, MOD:  --sids 1-10, --voices <n> (1 to 3 per SID), --grid <beats>,
                      --no-drums, --no-bend, --transpose <n>, --quality
GoatTracker:          --speed <n> (-S) and --hard-restart-adsr <hex> (-A) it is played with,
                      --rows-per-beat <n> (default 4)
Songs:                --song <n> (GoatTracker, CheeseCutter, SF2), --subtune <n> (SID-Wizard)

Examples:
  sidsource import tune.mid -o tune.yaml
  sidsource import song.sng --speed 2 --hard-restart-adsr 0000

${exits("0 written, 2 usage, 3 unreadable input, 5 limit.")}`,
};
