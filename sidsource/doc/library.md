# Library

The public API is not final. These functions exist today:

```ts
import { readFileSync, writeFileSync } from "node:fs";
import { parseSidSource, compileSidSourceToPrg, compileSidSourceToSid } from "sidsource";

const doc = parseSidSource(readFileSync("song.sidsource.yaml", "utf8")); // throws SidSourceValidationError
const result = compileSidSourceToPrg(doc);
const { sid } = compileSidSourceToSid(doc, result.prg);

writeFileSync("song.prg", result.prg);
writeFileSync("song.sid", sid);
```

`parseSidSource` rejects unknown fields, unknown pattern names and out-of-range values with an error that names the path in the score. The compile result also carries `entryAddress`, `initAddress`, `playAddress`, `loadAddress`, `endAddress`, `totalFrames`, `framesPerSecond`, `durationSeconds`, `worstCaseCyclesPerCall`, `basicFreeBytes`, `warnings` and, when there are findings to report, `lint`. The package has further entry points, for example `sidsource/sid-file`, `sidsource/engine`, `sidsource/verify`, `sidsource/format`, `sidsource/transform`, `sidsource/export`, `sidsource/reconstruct` and `sidsource/play`. The `exports` field of [`package.json`](../package.json) lists all of them, and this page describes the main ones.

The compiler measures the player's cost and reports it. `worstCaseCyclesPerCall` in the compile result is a conservative cycle estimate. Typical songs use roughly 20 to 65 raster lines per frame. The library entry point `sidsource/reference` renders through an external `sidplayfp` binary.

## SID files

`sidsource/sid-file` reads and writes PSID and RSID files (versions 1 to 5): `parseSidFile`, `writeSidFile`, `subtunes`, `songSpeed`, `effectiveInitAddress` and `md5ForSonglengths`. Invalid input throws `SidFileError` with a `code`. `sidsource/songlengths` parses the HVSC Songlengths database: `parseSonglengths`, `parseSonglengthsWithPaths`, `parseDuration` and `lookupSonglength`. Both are also exported from the package root. `sidsource/hvsc` has the header editor (`editSidHeader`), the Songlengths writer and verifier, the STIL parser and the SIDId matcher; see [doc/hvsc.md](hvsc.md).

```ts
import { readFileSync } from "node:fs";
import { parseSidFile } from "sidsource/sid-file";

const sid = parseSidFile(new Uint8Array(readFileSync("tune.sid")));
console.log(sid.name, sid.author, sid.songs);
// Fixture ä Generated 2 (for test/fixtures/sidfile/psid_v2_basic.sid)
```

Text fields (`name`, `author`, `released`) are Windows-1252. Parsing is lenient and reports recoverable deviations in `warnings`; `writeSidFile` is strict. `songSpeed` clamps songs above 32 to bit 31 for PSID v2 files without the PlaySID flag, because v2 and v2NG share version 2 and cannot be told apart.

## Formatting, diff and merge

`sidsource/format` rewrites a score in a canonical layout, compares two scores by meaning, and merges two edits of one base score. The command line has `sidsource format`, `diff` and `merge`, with `transform` and `generate` for the other authoring operations, and git diff and merge drivers; see [`doc/authoring.md`](authoring.md).

- `formatSidSource(text)` sorts the keys of the document, voices, patterns, instruments, sections and notes into the order of the language specification, writes strings with double quotes, writes short lists of scalars (at most 6 items and 72 characters) on one line, and keeps comments. A comment block that is followed by a blank line before the first key stays at the top of the file. Formatting a formatted score returns it unchanged. It throws the YAML error for text that is not YAML.
- `diffSidSource(a, b)` returns `{ changes, compiledEqual }`. Each change has a JSON-pointer-like `path`, the `before` and `after` values, and a class: `musical` (notes, tempo, timeline, sections), `synthesis` (instruments, waveforms, ADSR, filters, effects), `hardware` (SIDs, chip model, clock mode) or `structural` (everything else). Text that differs only in layout gives one `formatting` change. `compiledEqual` is true when both scores compile to the same PRG.
- `mergeSidSource(base, ours, theirs)` merges the maps of the three scores key by key, and lists of equal length entry by entry. When both sides change the same value differently, or one side deletes a value that the other changes, it returns `{ conflicts }` and no merged text. Otherwise it returns `{ merged, conflicts: [] }`, where `merged` is canonical text that has been parsed as a valid score. The changes are applied to the YAML document of `ours`, so its comments, anchors, aliases and flow style stay where the merge did not change a value; comments that belong to a value changed by the merge are lost. If an edit cannot be applied in place (for example below an alias), the whole result is written from the merged data, which drops all comments and expands aliases. The result then has `preserved: false` and a `warnings` entry that gives the reason; otherwise `preserved` is `true`. Check `preserved` before you replace a commented file with `merged`.

```ts
import { formatSidSource, diffSidSource, mergeSidSource } from "sidsource/format";

const base = formatSidSource(`title: Demo
sidsource: 1.8
tempo: 120
voices:
  - id: 1
    patterns:
      A: { groove: "C4 ~ ~ ~", length: 1 }
timeline: [{ bars: 1, layers: { v1: A } }]
`);
// sidsource: 1.8, title: "Demo", tempo: 120, ... (keys in specification order)

const ours = base.replace("Demo", "Demo tune");
const theirs = base.replace("C4", "D4");

diffSidSource(base, theirs).changes;
// [{ class: "musical", path: "/voices/0/patterns/A/groove", before: "C4 ~ ~ ~", after: "D4 ~ ~ ~", summary: "/voices/0/patterns/A/groove changed" }]

mergeSidSource(base, ours, theirs).merged; // title "Demo tune" and groove "D4 ~ ~ ~"
mergeSidSource(base, base.replace("C4", "E4"), theirs).conflicts;
// [{ path: "/voices/0/patterns/A/groove", base: "C4 ~ ~ ~", ours: "E4 ~ ~ ~", theirs: "D4 ~ ~ ~", summary: "Concurrent edits at /voices/0/patterns/A/groove" }]
```

## Transformations

`sidsource/transform` changes a score and returns `{ text, report }`. The text is canonical (see above). `report.changed` lists the paths that were edited, `report.preserved` names what the operation keeps, and `report.warnings` names the parts it left alone. Every transformation first checks that its input is a valid score, then parses and compiles its result. A transformation never returns a score that does not parse or compile: it throws `SidSourceTransformError` instead. The `code` is `input` (the text is not a valid score), `precondition` (an argument or the result is not acceptable, with the parser or compiler message), `out_of_range` or `unsupported`. Pass `validate: "parse"` to check only parsing, or `validate: "none"` to skip the checks for a fragment that is not a complete score.

| Function | Effect |
| --- | --- |
| `transpose(text, { semitones, scope? })` | Shifts notes, slides, bends, chord symbols and motifs. Drum voices and `kitNote` entries stay. Notes (and the wavetable offsets built on them) must stay in the playable SID range of the score's clock, otherwise `precondition`. `scope` selects voices (by id or name) and sections. A section scope is refused when a selected pattern is also played by another section. A note with an accidental keeps its style (flat stays flat); other notes follow the style the score uses more often. `semitones: 0` returns the input text. |
| `setTempo(text, { bpm })`, `scaleTempo(text, { factor })` | Set or multiply the tempo (30 to 220 BPM). Notes stay the same. A tempo at which a note becomes shorter than the player allows makes the result invalid, and the call throws `precondition`. |
| `substituteInstrument(text, { from, to })` | Replaces `instrument` and `inst` references. `to` is a defined instrument or a `lib:` recipe. |
| `quantise(text, { grid })` | Rounds explicit `len` values to the grid. Each bar group keeps its length. |
| `restructure(text, { order })` | Sets the timeline to the named sections or entries in the given order. Existing entries keep their modifiers and overrides. The same order returns the input text. |
| `humanise(text, { seed, maxShift })` | Varies explicit `len` values by up to `maxShift` beats with a seeded generator, in pairs inside a bar group. The same seed gives the same text. |

```ts
import { transpose, setTempo } from "sidsource/transform";

const up = transpose(base, { semitones: 2 });
up.report.changed; // ["/voices/0/patterns/A/groove"]
// the groove "C4 ~ ~ ~" is now "D4 ~ ~ ~"

setTempo(up.text, { bpm: 90 }).report.changed; // ["/tempo"]
```

## Retargeting

`sidsource/retarget` converts a score to another video standard, SID model or SID count, and optimises it for a byte or cycle budget. `sidsource retarget <score> --clock pal|ntsc --model 6581|8580 --sids <n> [--budget-cycles <n>] [--budget-bytes <n>] [--allow-changes] [-o <out>] [--json]` runs it from the command line. The library function `retargetSidSource(text, options)` returns `{ text, report }`; the text is a canonical, valid score. Every change in `report.changes` is `exact` (same music), `approximate` (close, with the measured difference) or `dropped` (absent in the result).

- Clock: frame counts (table steps, vibrato delay and fade, slides, portamento, bends, arpeggio rates, echo delays) keep their duration in seconds, rounded to whole frames; table `add` values keep their total change. Tempo stays in BPM. The report gives the timing error of each conversion in milliseconds and, per event kind (gate on and off, waveform, pitch jump, pulse-width jump), the worst and 95th percentile timing error measured by pairing the events of both compiled scores in order on the bundled emulator. A voice whose event counts differ between the two scores is reported as `not measured` with both counts, because order then says nothing. Call-bound constructs (`Cm7@arp`, `speed`) cannot be converted and are listed as approximate. A score that needs more cycles per call at the other clock declares `cpu: turbo`, and the report says so.
- Model: cutoffs in register units are mapped through the two nominal filter curves to keep their frequency, with the clamp at the end of the target curve reported. Cutoffs in Hz stay as written. Filter-table `add` steps are recomputed from the frequencies at the start and end of each step, because `add` is applied on every frame; when one integer add misses the end frequency by more than 3 %, the step is split in two (not when the table's loop is shared with the wavetable, which is never moved). Other sweep and offset deltas stay in register units; the report measures the resulting cutoff deviation over the whole register trace. Combined waveforms and CIA2 volume digis are listed as approximate, with the instruments named.
- SID count: voices are ranked (lead, bass, harmony, percussion, then copies such as echo and unison, by sounding time), up to three voices per remaining SID are kept, and the others are dropped. The report lists every voice with its rank and the reason.
- Budgets: `budgetBytes` limits the PRG size and `budgetCycles` the worst-case cycles of one play call, measured on the emulator. Steps that keep the register trace identical run first and are kept only if the trace is identical and the score gets smaller or cheaper. With `allowChanges`, lossy steps follow in a fixed order (copy voices, multispeed, table length), each reported with its measured effect. A budget that cannot be met gives the verdict `infeasible` with the best numbers reached; the command exits with 1 and writes no score.

## Engine

`sidsource/engine` renders and traces SID files with [libsidplayfp-wasm](https://www.npmjs.com/package/libsidplayfp-wasm) (reSIDfp or SIDLite). `sidsource/verify` compares the SID register writes of two tunes (levels T0 and T1) and, with a SIDLite engine, their PCM (level A0). The package is an optional peer dependency (`^1.3.0`): install it yourself (also for `render`, `trace`, `verify`, `reconstruct` of a SID file, local playback and the other commands that emulate the SID).

```bash
npm install libsidplayfp-wasm
```

Without it, `createLibsidplayfpEngine(...).render()` and `.trace()` throw `SidEngineUnavailableError` with a message that names the package and this install command; the original error is in `cause`. The command line then exits 4. Parsing, linting and compiling do not need the package. `engine.version` is the installed package version and reads "unknown" until the first render or trace has loaded it.

```ts
import { createLibsidplayfpEngine } from "sidsource/engine";

const engine = createLibsidplayfpEngine({ emulation: "sidlite" });
const { samples, md5 } = await engine.render({ sid, seconds: 10 });
const trace = await engine.trace({ sid, seconds: 10 });
```

### Trace

`trace` returns the SID writes as groups of four numbers (SID number, register, value, cycle). Cycles are counted from engine start. It never drops writes: if the trace buffer or `maxRecords` would be exceeded it throws `TraceOverflowError`.

- `maxRecords` defaults to 4,194,304 (2^22 records, 128 MB of Float64). Raise it explicitly for longer traces.
- With `onChunk`, records are delivered as they are produced and are not accumulated: the result has an empty `records` array and `count` gives the number of records delivered. An error thrown by `onChunk` or `onProgress` ends the call and propagates unchanged.
- `clock` defaults to the clock flag in the PSID header (PAL if the header gives none). It determines the slice length, the horizon and all cycle-to-time conversions.
- `horizonCycles` is `originCycle` plus the requested duration, where `originCycle` is the cycle at which the first PCM sample is produced. It is measured with a small PSID probe tune and is approximate for RSID or ROM-booted tunes, whose start-up time differs; verdicts are unaffected because both traces in a comparison share it. Records after the horizon are discarded, so traces of equal duration end at the same cycle. `cycles` is the end of the last rendered slice and can exceed `horizonCycles` by up to one slice (about 20 ms).

### Tracing and audio

`trace` also returns the PCM it rendered. With SIDLite this PCM is bit-identical to the PCM of `render` with the same request; the test suite compares SHA-256 hashes of both. With reSIDfp only the length and the RMS level are checked (within one percent), because the PCM of reSIDfp is not reproducible across freshly created engines, so a bit-exact comparison is not possible.

### ROMs

ROMs are optional. No ROMs are downloaded or bundled. Pass your own KERNAL, BASIC and character ROM images in the `roms` field of a request:

```ts
await engine.render({ sid, seconds: 10, roms: { kernal, basic, chargen } }); // Uint8Array images
```

Tunes that call the KERNAL or BASIC (RSID tunes, for example) may not advance without them. The test suite renders and traces the SID files that sidsource compiles without any ROM and finds SID writes at the expected play rate; other tunes are untested without ROMs.

### Verify

```ts
import { createLibsidplayfpEngine } from "sidsource/engine";
import { verifySid } from "sidsource/verify";

const engine = createLibsidplayfpEngine({ emulation: "sidlite" });
const result = await verifySid(referenceSid, candidateSid, { engine, pcmEngine: engine, seconds: 10 });
// result.level is "T0", "T1", "A0" or "none"; result.levels holds pass or fail per level.
if (result.firstDifference) {
  const { category, call, voice, register, cycle, timeSeconds } = result.firstDifference;
}
```

- T0: both tunes make the same writes in the same order in every player call.
- T1: the same writes with every write within `toleranceCycles` (default 0) of the reference. Cycles are compared from engine start, so a tune that starts writing later than the reference fails at its first write.
- A0: identical SIDLite PCM.
- A1: a calibrated comparison of reSIDfp PCM, for tunes whose register writes differ but may still sound the same. See below.
- A trace with no writes inside the horizon fails T0 and T1 with category `empty_trace`.
- The clock is taken from the PSID header of the reference tune unless `clock` is given. Every difference carries `cycle` and `timeSeconds` on that clock.

### A1: calibrated audio comparison

A1 compares two 48 kHz mono reSIDfp renders (with the pinned engine and ROMs) in windows of 1024 samples (hop 512, Hann), using 48 log-spaced band energies from 40 Hz to 16 kHz and the window level. After one global alignment of at most +-24 ms (a larger shift is a timing defect and fails), a window is bad when the mean band difference exceeds `thetaSpec` dB, the level difference exceeds `thetaLevel` dB, or only one of the two is above the -60 dBFS floor by more than `sGap` dB. The tune fails when `k` consecutive windows or `m` windows within 2 s are bad. A render that ends before the horizon counts its missing windows as bad. The result reports the lag, the number of bad windows, the first failing time and its class, the horizon and the SHA-256 of the rule file.

```ts
import { createLibsidplayfpEngine } from "sidsource/engine";
import { verifySid, loadA1Rules } from "sidsource/verify";
const engine = createLibsidplayfpEngine({ emulation: "sidlite" });
const residfp = createLibsidplayfpEngine({ emulation: "residfp" });
const result = await verifySid(reference, candidate, { engine, seconds: 60, a1: { engine: residfp, rules: loadA1Rules() } });
// result.levels.A1 is "pass", "fail" or "not evaluated"; result.a1.reason says why it was not evaluated.
```

**Status: approximate.** On the held-out tunes the frozen rules accepted 15 of 98 material defects (false accepts 15.3 %, 95 % interval 9.5-23.7 %) and rejected 4 of 18 benign changes (false rejects 22.2 %, 9.0-45.2 %; all four are 3-cent detunes). The bound for "verified within declared bounds" is 5 % for both, so A1 stays "approximate": a pass means the audio is plausibly the same, not that it is proven. Pitch-only changes (waveform swaps, small timing shifts, pulse width, filter cutoff) are the weakest area. `result.a1.status` carries the status, the CLI prints it, and [`data/verify/a1-heldout-report.json`](../data/verify/a1-heldout-report.json) lists the per-class rates and every misclassified case.

**Limits of the calibration.** The error rates are less reliable than their intervals suggest. Most benign controls were vacuous: the identical recompile read the same cached PCM, and the instrument-rename and duplicate-pattern refactors compile to identical SIDs and were skipped, so the effective benign set was 7 identical, 7 one-sample-delay and 4 detune items. The false-reject rate says little about how often A1 rejects equivalent tunes. Two benign classes of the design (inaudible voice volume, register reordering) were not implemented, and bases that do not compile to a PSID (`digi_groove`, `wall_of_sid`, and `ultisid_orchestra` in the held-out set) were excluded. [`data/verify/a1-limitations.md`](../data/verify/a1-limitations.md) lists these and the requirements for a second version (independently rendered benign controls that differ in their SID bytes).

When the rule file pins ROM hashes, A1 hashes the ROMs it is given (`--roms <dir>` on the command line) and reports "not evaluated" with the reason if they are missing or differ.

The thresholds come from `data/verify/a1-rules.json`, which `scripts/calibrate-a1.mjs` writes after a grid search over score-level mutations (wrong, missing and extra notes, octave errors, detuning, timing, envelope, waveform, pulse width, filter, sync and ring, percussion, sections) and benign refactors. See the rule file for the corpus, the split between development and held-out tunes, and the measured error rates.

## Versioning and support

- The package follows semantic versioning from 1.0.0. Before 1.0.0, a minor version may contain breaking changes. They are listed in [CHANGELOG.md](../CHANGELOG.md).
- A deprecated export or option is announced in the changelog one minor release before it is removed.
- Supported runtimes: Node.js 22.12 or later (the oldest version in CI is 22) and Bun 1.4.5 or later. The package uses Node.js modules (`node:fs`, `node:buffer`) and is not meant for browsers; the player it compiles runs on a C64.
- The package is ESM only. `require("sidsource")` loads it through `require(esm)`.
