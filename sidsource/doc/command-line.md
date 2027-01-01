# Command line

```text
sidsource validate <file> [--json] [--allow-dir <dir>]
sidsource compile  <file> [-o <out>] [--format prg|sid] [--loop|--no-loop] [--song <n>] [--json] [--allow-dir <dir>]
sidsource compile  <file> --target game --origin <addr> [options]            (see Using the player in a game)
sidsource lint     <file> [--loop|--no-loop] [--strict] [--json] [--allow-dir <dir>]
sidsource check    <file> [--max-bytes <n>] [--max-cycles <n>] [--origin <addr>] [--allow-dir <dir>] [--json]
sidsource examples [<name>] [-o <dir>] [--force] [--json]
sidsource verify   <reference.sid|score> <candidate.sid|score> [--song <n>] [--seconds <s>] [--level T0|T1|A0|A1] [--tolerance-cycles <n>]
sidsource render   <file.sid|score> [-o <out.wav>] [--song <n>] [--seconds <s>] [--rate <hz>] [--engine residfp|sidlite]
sidsource trace    <file.sid|score> [-o <out>] [--format csv|jsonl] [--song <n>] [--seconds <s>]
sidsource reconstruct <file.sid> [--song <n>] [--seconds <s>] [-o <score.yaml>] [--json]
sidsource reconstruct <trace> [--from vice-dump|siddump] [--clock PAL|NTSC] [--seconds <s>] [-o <score.yaml>] [--json]
sidsource convert  <in> [<out>] [--to <format>] [--from <format>] [options]
sidsource formats  [--json]
sidsource info     <file> [--from <format>] [--json]
sidsource import   <file> [--format <format>] [-o <out.yaml>] [options]
sidsource export   <score> [--format <format>] [-o <out>] [--driver <file>] [options]
sidsource render   <score> --stems [-o <dir>] [options]
sidsource format   <score>... [--check|--write]
sidsource diff     <a> <b> [--json] [--compile]
sidsource merge    <base> <ours> <theirs> [-o <out>]
sidsource transform <score> <operation>... [-o <out>]
sidsource generate [--style <s>] [--seed <n>] [--profile <p>] [-o <score>] [--prg <f>] [--sid <f>] | --list
sidsource complete <score> --op continue|harmonise|accompany|fill-section [options]
sidsource retarget <score> [--clock pal|ntsc] [--model 6581|8580] [--sids <n>] [options]
sidsource lock     <score> [-o <out>]
sidsource bundle   <score> -o <dir> [--force]
sidsource analyze  <file.sid|score> [--song <n>] [--seconds <s>] [--songlengths <file>] [--json]
sidsource compare  <a> <b> [--song <n>] [--seconds <s>] [--level T0|T1|A0|A1] [--no-ladder] [--json]
sidsource replica  <original.sid> <score|replica.sid> [options] | --corpus <tunes.json>
sidsource isolate  <file.sid> --voice <n> [--mute] [-o <out.wav>] [options]
sidsource preserve <file.sid> [-o <dir>] [options] | --verify <dir>
sidsource extract-instruments <file.sid|score> [-o <library.yaml>] [options]
sidsource play     <file> [--target local|vice|u64] [--host <h>] [options]     (see Playing and watching)
sidsource live     <score|tracker file> [--loop-section <name>] [--from-bar <n>] [--browser] [options]
sidsource watch    <score|tracker file> [--loop-section <name>] [--no-play] [options]
sidsource sid info|edit|player <file.sid|dir> [options]      (sid-info is the old name of "sid info")
sidsource songlengths lookup|verify|write ...
sidsource stil parse|query ...
sidsource --help | --version
```

`sidsource --help` describes every command, and most commands have their own `--help`. `compile --target game` has further options, described in [Using the player in a game](game.md#using-the-player-in-a-game).

- `convert`, `formats`, `info`, `import` and `export` read and write other formats; `export` also writes the event list, and `render --stems` one WAV per voice. See [doc/interchange.md](interchange.md).
- `format`, `diff`, `merge`, `transform` and `generate` are described in [doc/authoring.md](authoring.md); `complete` under [Composing and completing](#composing-and-completing) and `retarget` under [Retargeting](library.md#retargeting).
- `lock` writes the SHA-256 of each library that a score imports into the score; `bundle` writes the score and its libraries into one directory that compiles offline. See [Asset libraries](../data/sound/sidsource.md#asset-libraries).
- `check` reports size and player cycles of a score or tracker file and fails at a limit; see [doc/tracker-diff-and-check.md](tracker-diff-and-check.md#sidsource-check).
- `analyze`, `compare`, `replica`, `isolate` and `extract-instruments` are described in [doc/analysis.md](analysis.md), `preserve` in [doc/preservation.md](preservation.md).

- `validate` parses the score. Exit 0 when valid; exit 3 and the path of the first error (`Invalid SIDSOURCE at $.voices[0].adsr: ...`) otherwise.
- `compile` writes a PRG (default) or PSID. Without `-o` the file is named after the input, with `.prg` or `.sid`, in the current directory. A `-o` name ending in `.sid` selects PSID unless `--format` is given. `-o -` writes the bytes to standard output and the summary to standard error. `--json` prints the format, sizes, load, entry, init and play addresses, SID count, duration, frame counts and lint count. `--loop` (the default) and `--no-loop` select whether the song restarts at its end. The input file is never overwritten.
- `lint` prints the lint findings. It exits 0 for a valid score, whatever the findings; with `--strict` it exits 1 when there is a finding that is not an informational note.
- `examples` lists the bundled example scores. `examples <name>` prints one to standard output, or with `-o <dir>` writes `<dir>/<name>.yaml`; an existing file is only replaced with `--force`.
- `verify` compiles a score argument to a PSID, then compares reference and candidate at the levels described under [Verify](library.md#verify). `--level` is the weakest level that counts as a pass (default `A1`); the levels up to it are evaluated. The output names the highest level reached, the status of each level, the first difference and the horizon. The horizon is `--seconds`, else one pass of a score, else the songlengths entry, else 30 s, and at most 180 s. A1 uses the frozen rule file in `data/verify/a1-rules.json`, or the file given with `--a1-rules`. `--align-calls <n>` (default 0, verify only) delays the candidate render by `n` player calls (one video frame each, negative values advance it) before A1 compares the audio, to compensate a known start-up latency of a third-party reference player. A1 searches a lag of only +-24 ms, so it cannot absorb an offset of several frames. For a score against a third-party tracker player (GoatTracker), the tests pass the player's start-up offset (7 calls) and treat A1 as reported, not required: the players are different programs, so A1 can still fail while the per-call agreement thresholds hold. For the GoatTracker version fixtures, the 7-call alignment lowers the bad windows of GTS5 from 271 to 192 of 561.
- `render` writes 16-bit mono PCM as a WAV file (48 kHz by default, reSIDfp by default). `trace` writes the SID register writes as CSV (`sid,address,value,cycle`) or JSON lines, to standard output or `-o`. `trace --json` needs `-o`, because standard output carries the trace otherwise.
- `sid info` prints the PSID/RSID header, the Songlengths entry and the STIL entry (`sid-info` is the old name); `sid edit` changes header fields and leaves every other byte alone; `sid player` identifies the player with SIDId signatures; `songlengths` looks up, verifies and edits Songlengths files; `stil` parses and queries STIL.txt. They are described in [doc/hvsc.md](hvsc.md).
- `reconstruct` recovers a SIDSource score from a SID tune. The tune is traced on SIDLite for `--seconds` (default 180, always reported), the recovered score is compiled and traced again, and the two traces are compared call by call (F-diff). The score goes to `-o` or standard output; `--json` prints the envelope with `result: { file, output, score, report }` (horizon, call rate, unsupported features, F-diff summary, language-extension candidates with reproducers). `--song` is the 1-based PSID subtune. Exit 0 when the strict F-diff shows no difference (`report.strictExact`: register state, in-call control write order and call timing, standard alignment, score compiles); otherwise exit 1 with `ok: false` and the result. `report.registerStateExact` is a secondary, weaker value: it ignores control-write order inside a call (a test-bit pulse `$09` then `$41` equals `$41` alone), which registers a call writes, and call timing; it is not audio equality. Unreadable or invalid input exits 3. Library: `reconstructSid` from `sidsource/reconstruct`.
- `--allow-dir <dir>` (repeatable) permits `file:` sample sources below `<dir>`. Without it they must lie below the current directory (symbolic links are resolved first). The command never uses the network.
- Run options of `verify`, `render` and `trace`: `--progress` writes progress to standard error (never standard output), `--max-seconds`, `--max-records` and `--max-bytes` bound the audio length, the trace size and the input and output size, `--roms <dir>` supplies `kernal.rom`, `basic.rom` and `chargen.rom`, `--clock PAL|NTSC` overrides the header (and `--model 6581|8580` for `render`). Ctrl-C (SIGINT) aborts the run through an `AbortSignal` that is passed to the library; a second Ctrl-C ends the process at once.

### Breaking changes of the command line

Compared with the earlier command line: an invalid score and an unreadable input file now exit 3 (they exited 1 and 2); an unwritable output path exits 3 (it exited 2); a failed verdict is the only case that exits 1. With `--json` the output is now an envelope `{ "ok", "command", "result" }` or `{ "ok": false, "command", "error": { "category", "message", "details" } }` instead of one flat object per command, and the file name of a failed validation moved to `error.details.file`. A second Ctrl-C exits 5.

### JSON output, error categories and exit codes

With `--json` every command prints one JSON document on standard output:

```json
{ "ok": true, "command": "verify", "result": { } }
{ "ok": false, "command": "verify", "error": { "category": "input", "message": "cannot read b.yaml: ENOENT", "details": { "file": "b.yaml" } } }
```

`ok` is false for a failed verdict (for example verify below the requested level, or `lint --strict` with findings); such a document has a `result` and no `error`. An operational failure has an `error` and no `result`.

| Category | Exit | Meaning |
| --- | --- | --- |
| (none, failed verdict) | 1 | the check that a command was asked to make failed, for example `verify` below the requested level, `lint --strict` findings, differences found by `diff`, `compare` or `format --check`, `merge` conflicts, an inexact `reconstruct`, or an infeasible `retarget` budget |
| `usage` | 2 | unknown command or option, missing or invalid argument, refusing to overwrite an input file |
| `input` | 3 | unreadable or invalid file (including SID files), unwritable output path |
| `validation` | 3 | the score is invalid; `details.path` is the JSON path of the first error |
| `engine_unavailable` | 4 | `libsidplayfp-wasm` is not installed or could not be loaded |
| `limit_exceeded` | 5 | a `--max-*` budget or an engine limit was exceeded |
| `aborted` | 5 | the run was cancelled (SIGINT) |
| `internal` | 70 | an unexpected error |

Operational failures never use exit code 1, so a failed verdict cannot be mistaken for a broken run. Every command is a library function (`compileSidSourceBytes`, `lintSidSource`, `loadTune`, `verifyTunes`, `renderTune`, `traceTune`, `sidInfo`, ...); the command line only translates arguments and output. `classifyError` maps any thrown error to its category.

## Tracker files as input

A command that takes a score also takes any other file that `sidsource formats` lists as readable. The format is
recognised by the content first, then by the extension. The file is imported into SIDSource text and the command works on
that text alone, so what it reports, renders or plays is SIDSource's reading of the file, not the sound of the tracker's
own player. Every run that imported a file says so in one line on standard error with the number of losses the importer
reports and the first ones. With `--json`, the result has `imports` with every loss. The input file is never changed.

| Commands | Tracker, MIDI, MusicXML, ABC, MUS, MOD file | SID file or register trace |
| --- | --- | --- |
| `validate`, `lint`, `compile`, `transform`, `complete`, `retarget` | imported | refused: `reconstruct` |
| `export` (also `--format swm`, `swi` and `vice-dump`), `render --stems` | imported | refused: `convert`, `isolate` |
| `render`, `trace`, `analyze`, `compare`, `replica`, `extract-instruments` | imported | SID file read as it is |
| `verify` | refused, see `convert --verify-native` | SID file read as it is |
| `play` | imported | played |
| `watch`, `live` | imported at every save | refused: `play` |
| `check` | GoatTracker, SID-Wizard, CheeseCutter and SID Factory II run in the editor's player; others imported | refused: `analyze`, `sid info` |
| `diff` | two files of those four editors are compared as they are; other pairs are imported | refused: `compare` |
| `isolate`, `preserve` | refused: `render --stems`, `convert` | SID file read as it is |
| `reconstruct` | refused: `convert` | read |
| `format`, `merge`, `lock`, `bundle` | refused: `convert` (these work on a score file) | refused |

A refused file ends the command with exit code 3. `--song` selects the song of an imported file (`compile --song` counts
from 0, as for a score). `compare` and `replica` add that the comparison is with SIDSource's playback of the
imported score. `import`, `convert`, `formats` and `info` are described in [interchange.md](interchange.md).

## Playing the compiled files

- **VICE**: open the PRG with `x64sc song.prg` (autostart), or attach it from the emulator's menu. VICE needs a normal C64 setup with ROMs.
- **sidplayfp**: play the PSID, for example `sidplayfp song.sid`. sidplayfp emulates the SID and CPU only, not the C64's analogue audio path, so it sounds close to a real machine but not identical.
- **Real hardware**: copy the PRG to a disk image, SD card or other storage the machine can read, then `LOAD` and `RUN` it. On an Ultimate 64 or C64 Ultimate you can also run the PRG from the file browser or through c64bridge. Pitch and tempo are correct on PAL and NTSC machines because the PRG detects the video standard.

A SID file that uses the FM chip of an SFX Sound Expander or FM-YAM is rendered and played with it by `render` and by `play --target local`. The chip model is the YM3812 by default; `--fm-chip YM3526` selects the older chip. See [analysis.md](analysis.md#tunes-that-use-the-fm-chip) for what the other commands do with the FM part.

## Compile outputs

| Output | Contents | Limits |
| --- | --- | --- |
| **PRG** | A program loaded at `$0801` and started with `SYS 2061`. It detects PAL or NTSC, programs CIA 1 timer A for the song's play rate, installs an IRQ handler and returns to BASIC while the music plays. | Up to 10 SIDs and 30 voices. Must end below `$D000`. CIA2 volume digis (sampled sound) are available here. |
| **PSID** | A SID file with the same player (init `$0810`, play `$0813`) for SID players. | Version 2, 3 or 4 for up to 3 SIDs, [version 5](../data/sound/sidsource.md#sid-files-with-many-sids) for up to 10. A score with samples becomes an RSID file, because samples need the interrupts of a real C64. |

## Playing and watching

```sh
sidsource play song.yaml                                  # play a score once
sidsource play song.yaml --solo 1,2 --from-bar 17         # two voices, from bar 17
sidsource play tune.sid --song 2 --seconds 30             # a PSID or RSID file
sidsource play melody.mid --target vice                   # any file that convert reads
sidsource play song.yaml --target u64 --host 192.168.1.20 # an Ultimate 64, C64 Ultimate or Ultimate-II
sidsource live song.yaml --loop-section chorus            # edit while it plays
sidsource watch song.yaml --target vice                   # start again on every save
sidsource watch song.yaml --no-play --json                # check only, one JSON object per event
```

`play` takes a SIDSource score, a PSID or RSID file, or any input that `convert` reads (MIDI, MusicXML, ABC, GoatTracker, Furnace, SID-Wizard, MOD and the others). `live` and `watch` take a score or such a file other than a SID file, and import it again at every save; a file that cannot be read at the start ends the command. `sidsource play --help`, `sidsource live --help` and `sidsource watch --help` list every option.

| Target | What it uses | Notes |
| --- | --- | --- |
| `local` (default) | The libsidplayfp engine renders in 20 ms slices into `paplay`, `pw-play`, `aplay`, `ffplay`, `mpv` or sox `play`, the first one on `PATH`. `--player` or `SIDSOURCE_PLAYER` names another program, which receives a WAV stream on standard input. | Needs the optional package `libsidplayfp-wasm`. A score with more than three SIDs is played as a version 5 SID file. Does not play digi samples or the Ultimate Audio sampler; the other voices of such a score are played (`render` mixes the sampler in). |
| `vice` | `vsid` for a SID file, else `x64sc` or `x64` with the PRG, without a window. `--vice` or `SIDSOURCE_VICE` names the program, `--vice-arg` passes arguments to it. | Needed for digi samples (PRG). Your VICE settings apply; they are not saved. |
| `u64` | Not tested on hardware. The Ultimate REST API: upload and run (`runners:sidplay`, or `runners:run_prg` for a score with samples, more than 3 SIDs or `cpu: turbo`), and `machine:reset` to stop. | Only with `--target u64 --host <h>`. The network password is read from `SIDSOURCE_U64_PASSWORD`. Redirects are refused. Under Bun, nothing is sent while a proxy variable applies to the host, because Bun would send the password to the proxy. `--detach` leaves the machine playing. The command does not change the device configuration. |

Behaviour:

- `play` plays a score once; `--loop` repeats it. A score with `end` plays once in any case. A SID file plays until Ctrl-C unless `--seconds` is given. `watch` loops by default.
- Ctrl-C, SIGTERM and SIGHUP stop the sound, end the audio player or VICE (or reset the Ultimate) and exit 0. The processes that were started are also ended when `sidsource` exits for another reason. A `sidsource` process that is killed with SIGKILL cannot do this.
- `--song` counts from 1, as for `render` and `convert`.
- `--solo` and `--mute` take voice ids, voice names or digi voice ids. A voice that echoes, follows or doubles another voice is heard only together with its source. Ring modulation, hard sync and a shared filter still depend on the voices that were silenced.
- `--from-bar` cuts the score at the section that contains the bar. The local target then discards the audio up to the bar and starts exactly there. VICE and the Ultimate start at the first bar of that section. Voice state that earlier sections would have left behind is not reproduced.
- `--loop-section` loops one section, named or given by its position in the timeline. If its last note is too short to be followed by its first note, a bar of rest separates the repeats, and the command says so.
- `watch` watches the directories of the score, of the `file:` samples it reads and of the libraries it imports, so it follows editors that save by renaming a new file over the old one. It also follows the targets of symbolic links and directories that are removed and created again. It waits for 60 ms without changes (`--debounce`). A save that changes nothing does not restart the music. An invalid version is reported as `file:line:column` and the last valid version keeps playing; if no version was valid yet, nothing plays.

### Composing with `live`

`sidsource live <score>` plays a score in a loop on this computer and replaces what plays on every save.

- The new version takes over at the bar and beat that is playing, also after a change of the tempo. The sound does not stop, and a note that both versions hold sounds on. If the score became shorter than the position, it goes on where it repeats. Voice state that sections before the present one leave behind may be missing until the whole score is compiled, a moment after the change is heard.
- An invalid version is reported as `file:line:column`, and the last valid version keeps playing; if no version was valid yet, nothing plays. A mistake in a section that does not play yet may be reported a moment after the change is heard; then the last valid version returns.
- On Linux the sound goes to `paplay` if it is installed. On macOS and Windows, which have no program that plays a stream, and with `--browser` or `--port`, it goes to a page in the default browser. Browsers play no sound before a click, so click "Start the sound" once. `--no-open` only prints the address. `--player` and `SIDSOURCE_PLAYER` choose another program; only `paplay` reports how far it has played, so others may react later.
- The page that was opened last has the sound; an earlier tab says so and stops. The server of the page listens on 127.0.0.1 only, serves the four files of the page and the sound, and refuses requests without the random token of its address, for another host name or from another origin.
- Digi samples and the Ultimate Audio sampler are not heard, as with `play --target local`.
- With `--json` each line is an event. `playing` has `bar`, `beat` and `latencyMs`, the estimated time from the moment the save was seen until its first sound leaves the output.

[Performance](performance.md#reaction-time-of-live) has the measured times. `watch` starts the tune again on every save and also plays on VICE and an Ultimate.

Library: `sidsource/play` exports `readPlaySource`, `buildPlayTune`, `openPlayTarget`, `playLive`, `watchScore`, `selectScore` and the targets.

```ts
import { readFileSync } from "node:fs";
import { buildPlayTune, openPlayTarget, readPlaySource } from "sidsource/play";

const target = openPlayTarget({ kind: "local" });
const source = await readPlaySource(readFileSync("song.yaml"), { name: "song.yaml" });
const playback = target.play(buildPlayTune(source, { target: "local", solo: ["1"] }), { seconds: 10 });
await playback.done; // playback.stop() ends it earlier
```

## Composing and completing

`generateSidSource({ composer: 2, profile: "chip-aaba-minor", seed: 1, root: "C3", style: "chiptune", system: "PAL" })`
generates a form-structured piece from one of 33 profiles (see `data/compose/profiles.md`); the default generator is unchanged.
`sidsource generate --seed 7 -o song.yaml --prg song.prg` does the same from the command line. `sidsource complete song.yaml --op continue --bars 8` appends a section, and `--op harmonise`, `--op accompany` and
`--op fill-section` add a harmony voice, a bass and percussion, or a missing section. Voices and sections that the
operation does not target keep their register output; the command verifies that by tracing both scores. Not compared, and named in the
result: the ring-out tail of a score with `end` when new entries follow the original ones (continue, fill-section at the end), and the
hard restart before a continued voice's next attack. See `sidsource complete --help`
and the "Generating and completing scores" section of `data/sound/sidsource.md`.
