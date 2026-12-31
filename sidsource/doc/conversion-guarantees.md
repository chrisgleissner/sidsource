# Conversion guarantees

This document defines what SIDSource may claim about a converted song, how each claim is checked, and when a check fails or stays open. It is the specification of `sidsource convert --verify-native`, `--require` and `--lossless`. Every rule has an identifier (`V01` and so on) so that a test can name the rule it covers.

A check compares two **executions**: the *reference*, which is the source project played by the player of its own editor, and the *candidate*, which is the converted project played by the player of the target editor. SIDSource importers and exporters take no part in an execution.

## 1. Results

- **V01** A result is `PASS`, `FAIL`, `INCONCLUSIVE` or `NOT_RUN`. `NOT_RUN` means that nobody asked for the check.
- **V02** `PASS` needs positive evidence: the comparison ran, compared at least one item, covered the horizon it reports and found no difference.
- **V03** `FAIL` needs a counterexample. The report contains the first one.
- **V04** Everything else is `INCONCLUSIVE` with a reason code of section 6. A missing player, a timeout, a limit, a crash and an empty comparison are never `PASS`.
- **V05** The six guarantees are independent. A result is never derived from another one and never changes the status of another one.
- **V06** When a difference was found before a run stopped early, the result is `FAIL`, not `INCONCLUSIVE`.

## 2. Guarantees

| Guarantee | `PASS` means |
| --- | --- |
| `binary` | Converting the output back to the source format gives the source file byte for byte. |
| `project` | Every element of the source project is present in the output project with an equal meaning (section 3). |
| `musical` | Both executions have the same musical state in every player call, within the tolerances of section 4. |
| `register` | Both executions write the same values to the SID registers, at the level the result names (section 5). |
| `audio` | Both executions render to identical PCM samples under the recorded emulator configuration. No shift and no tolerance is applied. |
| `perceptual` | The calibrated A1 comparison of [analysis.md](analysis.md) finds no audible difference. This is an estimate, and the report marks it `approximate: true`. |

- **V07** `perceptual` is never described as identical, equal or lossless, in text or in JSON.
- **V08** `audio` compares the whole horizon of the register comparison. When rendering that horizon is not possible, `audio` is `INCONCLUSIVE`.

## 3. Project comparison

The elements are: song title, author and copyright; subtunes; order lists with transpositions, repeats and loop positions; patterns with their length and rows; notes, rests, ties, gate commands, instrument numbers and commands with parameters; instruments with name, envelope, gate and restart settings; wave, pulse, filter, speed, tempo and chord tables; tempo and player-call rate; SID count, addresses and models; unused instruments and unreferenced patterns.

- **V10** Each element of the source is reported once, as `EXACT`, `EQUIVALENT`, `EXPANDED`, `APPROXIMATE`, `UNSUPPORTED` or `UNKNOWN`.
  - `EXACT`: the same native value. `EQUIVALENT`: another encoding with the same meaning for every input the player can receive. `EXPANDED`: the same playback, but sharing or structure is gone, for example a shared pattern that became two copies. `APPROXIMATE`: a different value. `UNSUPPORTED`: absent from the output. `UNKNOWN`: not classified.
- **V16** A player also selects some elements by their number, without a reference: GoatTracker instruments 1 (the start instrument of every channel) and 63 (the start tempo), instrument 0 of CheeseCutter and SID Factory II, instrument 1 of SID-Wizard (read for a note before any instrument column), the table programs and chords at row 0 of CheeseCutter and SID Factory II, and the rows of SID Factory II tables other than the commands. Within one format such an element is paired by its number only. Another value under its number is `APPROXIMATE`.
- **V15** An element that playback never reaches, such as an unused instrument, may be `EQUIVALENT` only when a probe confirms it: a copy of each project that plays the element is run natively and compared by `musical`. Without a probe the element is `UNKNOWN`. The copy is built from the native bytes: its first subtune plays one pattern on the first voice, which is the element itself after a held C-4 of the start instrument, or notes at C-1, C-4 and F#-6, each held and released, with the instrument or with an instrument that uses the table, chord or command. A probe confirms what it plays: 62 rows at the song's tempo, not every input of the player. There is no probe for GoatTracker songs of the formats `GTS!` and `GTS2`, for tempo tables, and, outside driver 11, for SID Factory II tables. At most 200 probes run for one conversion, each over at most 30,000 calls, after the other checks. No probe runs when `project` is already `FAIL` without them; those elements stay `UNKNOWN`.
- **V17** Across formats, an instrument and a pattern are `EQUIVALENT` only when a probe confirms them against their counterpart: the instrument of the same name or else of the same position, and the patterns that the output plays at the same places of the order lists or else the pattern of the same position. A probe that differs leaves them `UNKNOWN`, because it can also differ through the pairing. A table or chord is `EQUIVALENT` when everything that refers to it is. The number of the format version is `EQUIVALENT`. Settings, tempo values and drivers that the output format does not have stay `UNKNOWN`. Probes play at the tempo of the first subtune, so for a source without tempo values an output whose subtunes start at different tempos is a `FAIL`: the later tempo is reported as `added`.
- **V11** `project` is `PASS` when all elements are `EXACT` or `EQUIVALENT`, `FAIL` when any is `EXPANDED`, `APPROXIMATE` or `UNSUPPORTED`, and otherwise `INCONCLUSIVE`.
- **V12** The output project is read from the bytes that will be written, not from the converter's own data.
- **V13** Every byte of the source file belongs to an element, to a structural field of the format or to declared padding. A byte that belongs to none makes the result `INCONCLUSIVE` (`unexplained-bytes`).
- **V14** The number of subtunes, SIDs, instruments and patterns is compared before their content. Elements that the output has and the source does not have are reported as `added`. An added element that can be reached during playback is a `FAIL`.

## 4. Musical comparison

The musical state is the state of the SID registers at the end of each player call. For every SID and voice, and for every call:

| Item | Must agree |
| --- | --- |
| Gate bit | exactly, in the same call, also for an idle voice (V26) |
| Waveform, sync, ring and test bits | exactly |
| Attack, decay, sustain, release | exactly |
| Frequency | within 5 cents or one register unit, whichever is larger; compared when a waveform is selected and the test bit is clear |
| Pulse width | within 8 units of 4096; compared when the pulse waveform is selected |
| Filter cutoff | within 4 units of 2048; compared when at least one voice is routed to the filter |
| Resonance | exactly; compared when at least one voice is routed to the filter |
| Routing, filter mode, voice 3 off, volume | exactly |

- **V20** One item outside these limits in one call is a `FAIL`. There is no score, average or permitted number of errors.
- **V24** Clock and cycles between player calls must be equal in both executions for `musical`, `register` and `audio`; otherwise the result is `FAIL`. When the source format does not store the call rate, both executions use the same assumed rate and the report lists it in `assumptions`. When one file stores the SID model and the other does not, both executions use the stored model, and the report lists it as an assumption of the side that does not store it. When neither file stores it, both executions use the model assumed for the reference. Different SID models are `environment-mismatch` only when both files store a model. The models are compared for the SIDs that both sides have. Different SID addresses of two executions on a C64 are a `FAIL` of `musical`, `register` and `audio`. When a file of either side does not store its addresses (a GoatTracker song file does not), the report lists them in `assumptions` and they are not compared. An execution timed by call names chips, not addresses.
- **V25** The frequency of a voice that is the sync or ring source of another voice is always compared, also when the voice itself is silent.
- **V26** Registers that cannot be heard because nothing has played yet are not compared. A voice is **idle** until its first gate-on in either execution of the subtune, counted over the compared range including the init routine. The following applies to both executions:
  - While a voice is idle, its waveform, sync, ring and test bits, envelope, frequency, pulse width, routing bit and test-bit sequence (V22) are not compared. Its gate bit is compared.
  - A voice that is the sync or ring source of a voice that is compared is compared itself, idle or not, by the rules of the table and of V25. Resonance, like cutoff, is compared only while a voice is routed to the filter in either execution. The routing bit of the external input is always compared. Filter mode, voice 3 off and volume of a SID on which no voice has been gated yet are not compared if each execution changes the register `$D418` at most once in the calls before the first gate-on of that SID. With more changes in either execution they are compared in all these calls, because repeated changes are audible as samples. From its first gate-on a voice is compared in every call, also after a release.

  The differences that these rules skip are counted in `idleDifferences`.
- **V27** `musical` does not claim equal audio. State that V21 and V26 leave out can still have small effects: an envelope value before the first gate-on can delay that attack, the oscillator phase or the noise sequence at the first note can differ, a 6581 lets a silent voice through faintly, and a single volume step is a click. `register` and `audio` compare all of this.
- **V21** Before a gate-on, players prepare the next note in different ways. Each adapter declares the number of calls of its player's hard restart for the instrument, at most 3. In the calls that lie inside the windows of both players, and only while the gate is off, differences of waveform, sync, ring, test, envelope, frequency and pulse width do not fail the check. They are counted in `restartDifferences`. The gate bit is always compared. A player without a declared window has none.
- **V22** Writes that change a register more than once within a call are compared by `register`, not by `musical`. When a call contains two or more changes of the same gate bit, of the same test bit or of the volume register, the call's sequence of changed values is also compared, exactly.
- **V23** The tolerances are constants of the report (`tolerances`). They are not options and are not widened for a format.

## 5. Register comparison

An execution is a list of `{cycle, sid, register, value}` in the order of the writes. It contains the writes of the init routine, repeated writes of the same value, and sample playback writes. `cycle` counts CPU cycles from the entry of the init routine. `call` 0 is the init routine; the player calls follow from 1. A write belongs to the call that was entered last, so writes of an interrupt between two calls belong to the earlier one.

| Level | Agreement |
| --- | --- |
| `cycle` | Same list, including every cycle number, with alignment 0. |
| `call` | In each aligned call the same list of `(sid, register, value)` in the same order, including repeated writes. Cycles may differ. |
| `tolerance` | In each aligned call, for each register the same sequence of values after writes that repeat the current value are removed; the same relative order of the control and envelope writes (registers 4, 5 and 6) of a voice; and for each remaining write, a distance from the start of its call that differs by at most 2,000 cycles. |

- **V30** The levels are tested separately. The result names the strongest level reached, in the order `cycle`, `call`, `tolerance`. `register` is `FAIL` only when no level is reached. The report holds the first divergence of each level that was not reached.
- **V31** The level `tolerance` reports the number of removed repeated writes for each side, the largest cycle distance seen and the limit used. A report never names a level without its limits.
- **V32** A divergence holds: subtune, call, cycle in both executions, seconds, SID, voice, register, expected and observed value, and one of `missing-write`, `extra-write`, `value`, `order`, `timing`, `length`. `length` is reported when both sides are timed by call and their songs stop or end at different calls; an execution on a C64 ends early only with a failure or a recurrence.

- **V36** An adapter whose player is not run on an emulated CPU reports its writes by player call only (`timing: "call"`). The level `cycle` is then not reachable, the distance limit of the level `tolerance` is one call, which `limits.cycles` reports, and the emulators of the two sides are not compared (`environment-mismatch` then concerns the SID models only). The Furnace adapter is of this kind: its unit is the engine tick.

- **V36** Furnace has no C64 player, and its writes carry only the number of the call. When one side is timed like this, `cycle` cannot be reached, `limits.cycles` is the length of one call, so `tolerance` and `call` say nothing about the time inside a call, and the emulator versions are not compared. The report marks such an execution with `timing: "call"`. Its horizon is always `limited`, because there is no machine state that could recur, so a required check on a Furnace side is at best `INCONCLUSIVE`. No renderer for a Furnace side is connected, so `audio` and `perceptual` are `INCONCLUSIVE` (`no-adapter`) when either side is a Furnace module.

### Alignment

Players start with different latency. Alignment is the number of calls by which the candidate starts later than the reference.

- **V33** Alignment comes from the two adapters, which derive it from the player version and the start tempo of the subtune. It is not searched for and not derived from the compared data. Its magnitude is at most 64 calls. The report shows it for each subtune.
- **V34** One alignment holds for the whole subtune. A drift is a difference.
- **V35** The calls that only one side has because of the alignment (the lead-in) are examined: a gate-on in the lead-in is a `FAIL`. With an alignment other than 0, a gate that is set at the end of the init routine of either side, or at the end of a lead-in call, is a `FAIL`. After the lead-in all SID registers must agree within the rules of the check that runs.

### Horizon

- **V40** All subtunes are compared. A subtune that was not compared makes the result `INCONCLUSIVE`. A GoatTracker subtune with an empty voice is left out by the relocator, so a file with one is `player-failed`, also when it is the last.
- **V41** The horizon of a subtune is `complete` only by `recurrence`: at the start of a call, the complete machine state of an execution (RAM, CPU registers and flags, SID registers, bank register) equals an earlier one. With loop start *s* and period *p* for each side and alignment *k*, the compared range starts at the first call, reaches at least max(*s* of the reference, *s* of the candidate - *k*) + lcm(*p*) in calls of the reference, and contains two passes of each loop. Equal output over this range proves equal output for all later calls. Whether a voice is idle (V26) is not part of the machine state: it changes once, at the first gate-on, so a call before that gate-on is exempt while its repetition one loop later is compared. The range holds two passes of each loop and therefore every first gate-on that can happen. `musical` compares at least up to *g* + lcm(*p*) - 1, where *g* is the call of the last first gate-on. Every state of the loop is then compared once after the last change of what is exempt, which is the strictest comparison that a later call can receive. When the loop of a SID without a gate-on changes `$D418`, the range holds at least two of these changes, so V26 counts the same as for an unlimited range.
- **V42** Otherwise the horizon is `limited`, with the basis `two-passes` when it covers the introduction and two passes of a loop common to all voices, and else `limit`. Slowly drifting state can differ after two passes, so `two-passes` proves nothing about later calls. The report gives the verified number of calls and seconds. A single check may be `PASS` for a limited horizon, but a required check then counts as inconclusive (`horizon-limited`).
- **V43** The default limit is 90,000 calls for each subtune (30 minutes at 50 Hz). A limit is never applied silently.
- **V44** A subtune in which neither execution sets a gate bit is left out of `musical`. `register` and `audio` compare it like any other subtune, and the level of `register` follows from all subtunes. When no subtune sets a gate bit, `musical` is `empty-comparison`. A subtune in which neither side writes to a SID after the init routine is reported as `silent`. A gate-on in only one execution is a `FAIL`.

## 6. Reasons for `INCONCLUSIVE`

| Code | Condition |
| --- | --- |
| `player-unavailable` | A required player, assembler or tool is not installed. |
| `player-unverified` | The binary or embedded driver does not match a pinned hash. |
| `player-failed` | The tool returned an error, the player jammed the CPU, or a call did not return in its cycle budget. |
| `no-adapter` | No native adapter exists for the format or the format version. |
| `timeout` | The time limit was reached. |
| `horizon-limited` | The horizon is not complete (V42). |
| `empty-comparison` | Nothing was compared (V02, V44). |
| `unsupported-runtime` | The player reads a source that the environment does not model, such as the raster position, a CIA timer or oscillator 3, or needs an interrupt that is not modelled: it enables an interrupt of the VIC (`$D01A`) or of a CIA, or it starts or loads a CIA timer. A write that only disables or acknowledges interrupts is allowed. The one exception is the call rate set by CIA 1 timer A (see below). |
| `unexplained-bytes` | V13. |
| `unknown-element` | An element is `UNKNOWN` (V11). |
| `environment-mismatch` | The two executions ran with different SID models or emulator versions. A different clock or call rate is a `FAIL` (V24). |

**Call rate set by CIA 1 timer A.** A player may set its own call rate, as SID-Wizard does at a frame speed above 1.

- During the init routine only, writes to the latch (`$DC04`, `$DC05`) and a start of the timer in `$DC0E` (continuous, counting CPU cycles) are allowed.
- When the init routine wrote the latch or started the timer, the latch must afterwards hold exactly the call interval that the image declares: latch + 1 = cycles between player calls. A byte that was not written has the value that the KERNAL leaves (`$4025` for PAL, `$4295` for NTSC). Any other interval is `unsupported-runtime`.
- When the timer calls the player (the latch was set, or the declared interval is not a video frame), the init routine must not leave it stopped, in one-shot mode or counting another source.
- After the init routine, a write to the latch, a start of the timer and, when the timer calls the player, any write to `$DC0E` that stops it or changes its mode are `unsupported-runtime`.

- **V50** An error that is not listed is an internal error. It ends the command with an error status and writes no output.

## 7. Independence of the evidence

- **V51** A native adapter takes the bytes of a project file and returns an execution. Its code does not import a SIDSource importer, exporter or tracker parser. A test checks the import graph.
- **V52** Each player, tool and embedded driver is identified by SHA-256. For CheeseCutter and SID Factory II the driver travels inside the project file, so the adapter compares it with the pinned driver before it runs it.
- **V53** The candidate execution uses exactly the bytes that will be written. The report contains their SHA-256.

## 8. Required checks

| Option | Effect |
| --- | --- |
| `--verify-native` | Runs `project`, `musical` and `register` and reports them. The results do not change the exit code. |
| `--require <list>` | Implies `--verify-native`, and runs and requires the named guarantees. `register:cycle`, `register:call` and `register:tolerance` require that level or a stronger one, in the order of V30; `register` alone accepts any level. |
| `--lossless` | Requires `project` and `musical` with a complete horizon, and no reported loss of severity `approx` or `lost`. `--require` adds to this list and cannot shorten it. |
| `--explain` | Prints the classification of each source feature for the target. With `--dry-run` nothing is written. |

- **V60** `--lossless` does not require `register`, because different drivers rarely write in the same order. The register level reached is always part of the report and of the one-line summary.
- **V61** All required checks must be `PASS` with a complete horizon. Otherwise no output file is created or changed, including the file of `--keep-score`. The report is still written. Before anything runs, the command refuses an output, `--keep-score` or `--report` target that is a directory, the input or the driver, the same file as another target or inside it, or in a folder that cannot be written.
- **V62** Each regular file is staged in its target directory. After verification the command publishes the converted file, the optional score and then the report. An interruption during verification preserves existing outputs and removes temporary files. Devices and pipes are written in place.
- **V63** Exit status: 0 for the verdict `PASS`, or `NOT_RUN` when nothing is required; 1 for `FAIL`; 6 for `INCONCLUSIVE`.
- **V64** `--lossless` fails at once, without running the players, when the plan already contains a loss of severity `approx` or `lost`. The verdict is `FAIL`, the exit status is 1, and the report lists the checks as `NOT_RUN` and the losses in `losses`.
- **V65** `--strict` keeps its meaning: it only refuses losses of severity `lost`. It says nothing about native playback.

## 9. Report

`--report` writes this JSON. Fields without a value are absent; `null` is not used.

```json
{
  "schema": "sidsource.verification/1",
  "verdict": "PASS",
  "required": ["project", "musical"],
  "source": { "file": "song.sng", "format": "goattracker", "sha256": "..." },
  "output": { "file": "song.swm", "format": "swm", "sha256": "...", "written": true },
  "guarantees": {
    "binary": { "status": "NOT_RUN" },
    "project": { "status": "PASS", "compared": 412, "elements": { "EXACT": 398, "EQUIVALENT": 14 }, "differences": [] },
    "musical": { "status": "PASS", "compared": 27648, "restartDifferences": 212, "idleDifferences": 96, "tolerances": { "cents": 5, "frequencyUnits": 1, "pulse": 8, "cutoff": 4, "restartCalls": 3 } },
    "register": { "status": "FAIL", "compared": 180224, "level": "none", "limits": { "cycles": 2000 }, "firstDivergence": { "cycle": {}, "call": {}, "tolerance": {} } },
    "audio": { "status": "INCONCLUSIVE", "reason": "timeout", "message": "..." },
    "perceptual": { "status": "NOT_RUN", "approximate": true }
  },
  "subtunes": [
    { "index": 1, "alignment": 7, "horizon": { "complete": true, "basis": "recurrence", "calls": 9216, "seconds": 183.9, "loopStart": 768, "loopCalls": 4224 } }
  ],
  "losses": [],
  "environment": {}
}
```

- **V70** `verdict` covers the required guarantees and, with `--lossless`, the losses. It is `FAIL` when a required check failed or V64 applies; else `INCONCLUSIVE` when a required check is inconclusive, did not run or has a limited horizon; else `PASS`. When nothing is required, it is `NOT_RUN`.
- **V71** `differences` holds at most 100 entries and `differenceCount` the full number. A cut list is never presented as complete.
- **V72** The report is deterministic: the same input, tools and options give the same bytes. It contains no time stamp, no duration and no absolute path.
- **V73** The readable report shows the same statuses, reasons and numbers as the JSON.

### Environment record

- **V74** `environment` contains all of the following. A value that the source file does not define is listed in `assumptions` with the value used.

| Field | Content |
| --- | --- |
| `clock` | `PAL` or `NTSC`, CPU frequency in Hz, cycles between player calls, call source: `cia` when the player sets CIA 1 timer A (section 6) or the interval is not a video frame, `frame` otherwise |
| `sids` | address, model and placement of each SID |
| `players` | for reference and candidate: name, version, SHA-256, build options such as relocation address |
| `emulator` | for register capture and for audio: name, version, emulation; whether video DMA delays are modelled |
| `audio` | sample rate, bit depth, channels, filter model, resampling; only when audio ran |
| `startup` | initial RAM fill, bank register, SID register state, power-on delay |
| `limits` | calls for each subtune and time limit |
| `sidsource` | version of SIDSource |
| `assumptions` | list of `{side, field, value, reason}`; `side` is `reference` or `candidate` |

- **V75** Initial memory is filled with a fixed pattern that is the same for both executions, and no random source is used.
