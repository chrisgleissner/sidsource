# 0003. SIDSource 1.9: what the version adds, and how its parts work together

Date: 2027-01-01

Status: Proposed

Decision record: [ADR-0021](../adr/0021-sidsource-1.9.md)

## Need

Songs of trackers need several constructs that SIDSource 1.8 does not have. Built one by one they would get different words, units and orders. This spec lists all known gaps, decides each, and defines every combination once.

Summary:

- 1.9 has nine parts: specs [0001](0001-tables-until-the-next-attack.md), [0002](0002-pitch-rests-on-the-row.md), [0004](0004-filter-tables-that-go-on.md) to [0009](0009-tempo-of-a-pattern.md), and the two small additions defined here (copyright line, lengths as fractions). FM voices ([0010](0010-fm-voices.md)) are a part of their own, after the others.
- Each part widens an existing field or adds one field. None is a register list.
- Nothing of it is accepted or built, except prototypes of 0001 and 0002. ADR-0005 asks for a measured gain before a record is accepted, and that is missing for the other parts.
- Three decisions are for the maintainer: see [Decision](#decision).

## Songs

### Gaps of the language

Each was tried in SIDSource 1.8, which refuses the text or cannot say it exactly.

| Gap | Songs | Decision |
| --- | --- | --- |
| Tables go on after the gate closes | 245 of 288 (model) | `tables_end`, [0001](0001-tables-until-the-next-attack.md) |
| Pulse table stops in the restart only | 113 of 117 (SW); 62 of 74 (SF2) have a moving pulse program | `tables_end: { pulsetable: hard_restart }`, 0001 |
| Filter table stops in the restart | 84 of 117 (SW) | `tables_end: { filtertable: hard_restart }`, 0001 |
| Pitch rests in the first call of a row | 117 instead of 65 of 288 pass (model) | `pitch_moves`, [0002](0002-pitch-rests-on-the-row.md) |
| Pulse table rests once in each pattern | 168 of 288 (model) | named place, see [below](#a-place-for-the-pauses-of-the-pulse-table) |
| Filter table from the present values | 47 of 240 (GT) | `continue`, [0004](0004-filter-tables-that-go-on.md) |
| Filter table one call after the gate | 9 of 20 (model) fall below 99.5 % by this alone | `delay`, 0004 |
| Cutoff runs through the end of its range | 6 of 240 (GT) | `wrap`, 0004 |
| Filter without a mode | 10 of 323 (GT), 2 of 117 (SW) | `type: none`, 0004 |
| Envelope in a wavetable | 16 of 323, 11 of 240 (GT) | `adsr` in a step, [0005](0005-envelope-in-a-wavetable.md) |
| Filter or volume change on a new note | 55 and 33 of 323 (GT) | `set` there, [0006](0006-changes-on-every-entry.md) |
| The same on a rest or before the first note | 36 of 323, 27 of 240 (GT) | `set` there, 0006 |
| Rest that begins before its pattern | 80 of 240 (GT) | `late` on rests, 0006 |
| Vibrato period in calls | 102 of 240 (GT) | `period`, [0007](0007-exact-vibrato-and-late-slides.md) |
| Vibrato above 12 Hz | 42 of 323 (GT), 20 of 117 (SW) | `period`, 0007 |
| Vibrato to one side | 12 of 117 (SW) | `direction`, 0007 |
| Vibrato that grows without end | 11 of 117 (SW) | `grow`, 0007 |
| Slide or glide one call late | 30 and 26 of 240 (GT) | `delay`, 0007 |
| Key tracking | 63 of 117 (SW) | `key_track`, [0008](0008-key-tracking.md) |
| Rows that change their length in the song | 84 of 288 (model), 90 of 323 (GT) | `tempo` of a pattern, [0009](0009-tempo-of-a-pattern.md) |
| Copyright line | 231 of 231 (GT) | `copyright`, here |
| Lengths in beats as fractions | every text with twelfths of a beat; no number known. Count `0.0833` in the 323 texts | fractions everywhere, here |
| FM sound | 17 of 61,722 files of HVSC | [0010](0010-fm-voices.md) |

GT: GoatTracker songs converted (240) or decoded (323). Model: 288 songs compared in an exact model of the GoatTracker 2 player, 20 of them for the filter. SW, SF2: decoded songs of SID-Wizard and SID Factory II. The numbers are needs, not gains. They do not add up, because a song can have several.

### Limits of the player

They need no new text. Each is a correction inside the player or the compiler.

| Limit | Songs |
| --- | --- |
| A glide of more than 255 calls is refused | 13 of 337, 9 of 240 |
| A vibrato with `rate` and `depth_reg` has a period of a multiple of four calls | stays, because of [ADR-0007](../adr/0007-existing-scores.md); `period` is exact |
| 255 steps for each kind of table | 3 of 62 texts with written-out pulse pauses |
| B7 is refused on PAL, also when `tuning.registers` gives it a value. It is out of range without one | 4 of 240 have a note out of range |
| `call_rate` together with `songs` is refused; very fast songs need too many cycles | no number known. The importer can count both messages |
| 16 values in `tempo.frames` | no number known. The importer can count it |

### Defects of the importers

The language has the construct already.

| Reported as lost or written at length | Construct |
| --- | --- |
| Filter on and no voice routed (51 of 240) | `route: []` |
| Pulse table that goes on from the note before (42 of 240) | `continue: true` |
| Commands beside a note, envelope or table changes of a held note (SF2, CheeseCutter, SID-Wizard) | `with`, `set` |
| Vibrato around a fixed wavetable pitch, slide in a wavetable (19, 14 of 240) | `add` steps with a loop |
| Wavetable pitch above the highest note (9 of 240; most of the 205 texts of another set that do not compile) | `reg` |
| Loop into another subtune (2 of 117 SW, 6 of 41 in its package) | put the order list of the other song behind the own one and set `loop_to`. The patterns are shared, so the text gets one line longer |
| Detune column of a wavetable (SW) | `cents` in a step |
| Pulse pause in each row | steps, see [the measurements](../../sidsource/doc/design/language-gaps.md) |
| Tempo change inside a bar moved to the next bar line (MUS) | a section that ends there |

`{ note: C4, legato: true }` after a slide differs from the specification in 52 of 240 songs. This is a defect of the program or of the specification and is examined apart from 1.9.

### Left out

| Left out | Reason |
| --- | --- |
| Free register writes | [ADR-0006](../adr/0006-no-register-lists.md): "The language gets no further construct for free lists of register writes." |
| Pitch or pulse that rests in the call that reads an event (DMC, Music Assembler, Future Composer) | No song can be counted: no importer reads these formats. ADR-0005 asks for "several real songs". In the traces 16 of 117 files of one of them rest only in some rows. If it comes, it is a third value of `pitch_moves`, `between_entries`. The pulse rest at the start of a note needs nothing: `continue: true` and a waiting first step say it |
| Slides in cents | `add` writes each song exactly, see [0007](0007-exact-vibrato-and-late-slides.md) |
| CheeseCutter's pulse table in the second restart call | [ADR-0001](../adr/0001-common-language.md): a rule of one player |
| External input through the filter (17 of 323) | No sound: nothing is connected to the input |
| Names of instruments, comments of patterns | No sound. YAML comments hold them |
| Volume tremolo, sample offset and retrigger of module samples | No number known. They concern samples and not the SID; the MOD importer can count them |

### A place for the pauses of the pulse table

Another design works on GoatTracker's pause in the last row of a pattern. If it needs a field, it stands beside `pitch_moves` in the frame grid and is named `pulse_moves`, with `every_call` as default. It has to follow these rules:

1. It counts and validates as `pitch_moves`, in the same four places, and is not taken from another grid.
2. It does not depend on where a pattern ends. A pattern that is divided sounds the same.
3. The pause is visible in the text, and its meaning names no tracker.
4. A table that rests keeps its step and its remaining frames. `delay` of other parts is not affected.
5. It acts before the offsets of `key_track`.

## What was tried

The table above names what each part replaces; each spec says why the existing text is not enough. For the two parts that are defined here:

- **Copyright.** The program writes a fixed text into the field "released" of a SID file. 1.8 refuses `copyright`. A YAML comment is lost in the SID file.
- **Lengths.** `length`, `len` and the points of a `bend` take `"1/12"`. `tempo.row`, `swing_unit`, `delay_beats`, `hold_beats`, `fermata`, `length_beats` and the beats of a filter movement take a number only. A writer has to write `row: 0.08333333333333333`.

## Scenarios

```gherkin
Scenario: a field of 1.9 in an older score
  Given a score with sidsource: 1.8 and tables_end in an instrument
  Then it is refused with "$.instruments.lead.tables_end: tables_end needs sidsource: 1.9; change the version in the first line"

Scenario: only the header changes
  Given any committed score of version 1.8
  When its first line says 1.9
  Then it compiles to the same bytes

Scenario: a fraction is the number
  Given tempo { frames: [1], row: 1/12 } in one score and row: 0.08333333333333333 in another
  Then both compile to the same bytes

Scenario: the copyright line
  Given copyright: 2027 Example Label
  Then the field "released" of the SID file is "2027 Example Label"
  And the player has the same bytes as without it
```

The scenarios for combinations are the rows of [the matrix](#what-happens-together). Each row with a number needs a test.

## Text

Three songs that use the parts. Without the fields of 1.9 they compile with SIDSource 1.8. With them they have never been played.

**A dance track with order lists.** The drums have one line for each hit, the bass opens with the pitch, and the last pattern gets faster.

```yaml
sidsource: 1.9
title: Last Tram
copyright: 2027 Example Label
tempo: { frames: [6], row: 1/4, pitch_moves: between_rows }
instruments:
  drum:
    waveform: pulse
    adsr: [0, 9, 15, 0]
    wavetable: [{ wave: noise, note: C6, frames: 2 }, { wave: pulse, note: G2, adsr: [0, 5, 5, 3] }]
  bass:
    waveform: saw
    adsr: [0, 8, 8, 4]
    filtertable: [{ cutoff: 260, resonance: 11, key_track: { C2: 0, C4: 320 } }, { add: 18, frames: 30 }]
  lead:
    waveform: pulse
    adsr: [1, 9, 9, 6]
    pulsetable: [{ set: 700 }, { add: 24, frames: 60 }, { add: -24, frames: 60 }]
    tables_end: { wavetable: next_attack, pulsetable: hard_restart }
    vibrato: { depth: 0.25, period: 6, delay: 10 }
voices:
  - id: 1
    instrument: lead
    patterns:
      tune: { length: 1/4, groove: ["E4 ~ G4 ~ A4 ~ ~ ~", "G4 ~ E4 ~ D4 ~ ~ ~"] }
      turn: { length: 1/4, tempo: { frames: [4], pitch_moves: between_rows }, groove: "E4 G4 A4 C5 D5 C5 A4 G4" }
  - id: 2
    instrument: bass
    patterns:
      walk: { length: 1/4, groove: ["A1 - A2 - G1 - G2 -", "E2 - E3 - C2 - D2 -"] }
      turn: { length: 1/4, tempo: { frames: [4], pitch_moves: between_rows }, groove: "A1 A2 A1 A2 G1 G2 E2 E3" }
  - id: 3
    instrument: drum
    patterns:
      beat: { length: 1/4, groove: "C4 - - - C4 - C4 - C4 - - - C4 - - C4" }
      turn: { length: 1/4, tempo: { frames: [4], pitch_moves: between_rows }, groove: "C4 - C4 - C4 C4 C4 C4" }
tracks:
  v1: { play: tune tune turn }
  v2: { play: walk walk turn }
  v3: { play: beat beat turn }
```

**A slow song with sections.** The filter never jumps: each chord goes on from where the last one left it. The volume is set beside the notes.

```yaml
sidsource: 1.9
title: Harbour Fog
tempo: 72
swing_unit: 1/4
instruments:
  pad:
    waveform: pulse
    adsr: [9, 8, 10, 11]
    pulse_width: 1400
    filtertable: { continue: true, steps: [{ add: 2, frames: 120 }, { add: -3, frames: 80 }] }
  flute:
    waveform: tri
    adsr: [4, 6, 11, 8]
    vibrato: { depth: 0.2, period: 10, delay: 20 }
  low: { waveform: tri, adsr: [2, 8, 10, 8] }
voices:
  - id: 1
    instrument: pad
    patterns:
      chords:
        length: 4
        groove:
          - { note: A3, set: { cutoff: 500, resonance: 6, volume: 10 } }
          - F3
          - { note: C4, set: { volume: 13 } }
          - G3
  - id: 2
    instrument: flute
    patterns:
      song: { length: 1, groove: ["- - E4 C5", "A4*2 - F4", "G4*3 E4", "D4*2", { note: "-", late: -6 }, "-"] }
  - id: 3
    instrument: low
    patterns:
      root: { length: 4, groove: "A2 F2 C2 G2" }
timeline:
  - { bars: 4, layers: { v1: chords, v3: root } }
  - { bars: 4, layers: { v1: chords, v2: song, v3: root } }
```

**A short piece for effects.** An alarm that gets wilder, a dive that waits, and a filter that is switched off for one voice.

```yaml
sidsource: 1.9
title: Airlock
tempo: { frames: [7, 5], row: 1/4 }
instruments:
  alarm:
    waveform: pulse
    adsr: [0, 0, 15, 4]
    vibrato: { depth_reg: 40, period: 8, direction: up, grow: 3 }
  dive:
    waveform: saw
    adsr: [0, 10, 10, 6]
    slide: { add: -60, delay: 12 }
    filtertable: { delay: 2, wrap: true, steps: [{ cutoff: 1800, type: bandpass, resonance: 12 }, { add: 24, frames: 90 }] }
  tick: { waveform: noise, adsr: [0, 3, 0, 0] }
voices:
  - { id: 1, instrument: alarm, patterns: { a: { length: 2, groove: ["A4 -"] } } }
  - { id: 2, instrument: dive, patterns: { a: { length: 2, groove: ["C6 C5"] } } }
  - id: 3
    instrument: tick
    patterns:
      a: { length: 1/2, groove: [C5, "-", C5, { note: "-", set: { volume: 9 } }, C5, "-", C5, { note: "-", set: { volume: 15 } }] }
timeline:
  - { bars: 4, layers: { v1: a, v2: a, v3: a } }
```

## Meaning

### Words

One idea has one word, and the units are those of 1.8.

| Word | Idea | Where |
| --- | --- | --- |
| `delay` | frames until something starts, 0..255 | vibrato (1.8), filter table, `slide`, `portamento` |
| `continue: true` | start from the present value | pulse table (1.8), filter table |
| `wrap: true` | count through the end of the range | pulse table (1.8), filter table |
| `add` | register units in each frame | as in 1.8 |
| `adsr` | four values 0..15, attack, decay, sustain, release | wavetable step too |
| `set` | change in an entry | every kind of entry |
| `late` | player calls by which an entry moves | every kind of entry |
| `tempo` | number or frame grid | song, section, track, pattern |
| `*_moves` | which calls move something | frame grid |
| `tables_end` | event that ends a table | instrument |

Times in frames are multiplied by `speed`; `late` counts calls, as today. `row` and every other length in beats take a number or a fraction.

**Places and merging.** A field of an instrument is taken over by `extends` and replaced by `with` as a whole, as today. So `with: { tables_end: { pulsetable: release } }` gives the tables that it does not name their default. Table steps are lists: a later list replaces the earlier one. `tables_end` and `key_track` cannot stand in `set`.

### The order of a call

1. The entries that begin in this call are found, with `late` and the grids.
2. For each voice, 1 to 3: release or start of a hard restart. Tables that end here stop.
3. For each voice: attack. Instrument, `extends`, `with` and the note fields give the sound. Tables go to their start, `continue` reads the present value, and delays begin.
4. For each voice: `set`.
5. For each voice: the tables whose delay is over take a step, wavetable, pulse table, filter table.
6. For each voice: the pitch moves, unless this call rests or a delay runs. The first call of a note has its start pitch.
7. Offsets: `key_track`, then `filter_mod` and the section. Then the limits of the range.
8. The registers are written in the order of `player`.

This is the observable result. A player may do the work in another order when every register has the same value at the end of the call.

### What happens together

| No. | Combination | Result |
| --- | --- | --- |
| 1 | `tables_end: next_attack` + `adsr` in a step, after a release | The step writes its envelope. The gate is closed, so its release value sounds |
| 2 | The same in a hard restart | The envelope of the restart stays |
| 3 | `tables_end` + `set: { gate: false }` | The note is not released, so no table ends. The next hard restart ends the tables that name `hard_restart` or `release` |
| 4 | `tables_end: { filtertable: hard_restart }` + another voice took the filter | Nothing stops: the table does not drive the filter |
| 5 | `tables_end` + `delay` of a filter table, release before the delay is over | The table still starts |
| 6 | `delay` + hard restart of the next note before the delay is over, with `filtertable: hard_restart` | The table does not start |
| 7 | `continue` + `delay` | The value is read when the delay is over |
| 8 | `continue` + `set.cutoff` on the same new note | The table goes on from the value of `set`: `set` acts before the first step |
| 9 | `continue` + `key_track` of the table before | The table's own value goes on, without the offset |
| 10 | `delay` + `set.cutoff` on the same note, and another table runs | `set` changes the value from which the running table goes on |
| 11 | `set.filtertable` + `filtertable` of the instrument on one new note | That of `set` runs. The other does not start |
| 12 | `wrap` + `key_track` | The sum wraps |
| 13 | `key_track` + `portamento`, `slide`, `vibrato`, `bend` | The offset follows the written note only |
| 14 | `key_track` + `set.key_track` or a note field | Unknown field, as today |
| 15 | `type: none` + `voice3_off` or `route` | Both act. The mode bits are 0 |
| 16 | `type: none` + `global_table` | Refused, as every filter field there |
| 17 | `adsr` in a step + `level`, accent | They change the attack only |
| 18 | `adsr` in a step + `hit` | `hit` leaves the envelope out |
| 19 | `adsr` in a step + `set.adsr` in the same call | The step has priority |
| 20 | `period` + `pitch_moves: between_rows` | The period counts the calls that move, so it is longer in time |
| 21 | `period` + `rate` on the note, on top of an instrument | The note replaces the other unit |
| 22 | `grow` + legato note | The depth goes on growing |
| 23 | `slide.delay` of the instrument + `portamento.delay` of the note | Each counts from the start of the note. While both move, their steps add up, as today |
| 24 | `portamento.delay` + a note that ends first | The glide does not begin. The next legato glide starts from the present pitch |
| 25 | `pitch_moves` + `late` | The rows stay. A note with `late: 2` starts two calls after the resting call |
| 26 | `pitch_moves` + `bend` in beats | Its length in time stays; the resting calls repeat the value, as 0002 says for durations |
| 27 | `tempo` of a pattern + `pitch_moves` of the song | That of the pattern counts, without the word `every_call` |
| 28 | `tempo` of a pattern + `late` of its first entry | The entry begins before or after the change; the rows do not move |
| 29 | `tempo` of a pattern + `echo`, `follow` with `delay_beats` | The beats are those of the voice that is followed |
| 30 | `tempo` of a pattern + `swing`, `feel: { swing }` | Refused, as for other grids |
| 31 | `late` on a rest + `gate_off` of the note before | The earlier of both closes the gate |
| 32 | `late` on a rest + `set` in it | The change moves with it |
| 33 | `set` on a new note + `chord`, `hit`, `with` | Once, at the start of the entry |
| 34 | `set` on a new note + `roll`, `ratchet`, `unison` | Once, at the first attack |
| 35 | `set` on a rest after a rest, or on a tie after a rest | The filter and the volume change. No voice register is written |
| 36 | `set.volume` + section `volume` or a ramp in the same call | As on a tie today |
| 37 | `set` in an entry + `echo`, `follow` | The copy changes its own SID, as on a tie today. On the same SID the change comes a second time |
| 38 | Loop of the song or a track | State goes through the loop: present filter, `grow`, running tables. A position after the loop can sound different from the first pass, as with `continue` today. The lint names it |
| 39 | `vibrato`, `slide` of 1.9 on a digi or sampler voice | Refused with the message of today |
| 40 | `tables_end: release` + everything | As without the field |

### Copyright and lengths

- `copyright`: text at the top level. It is the field "released" of the SID file, with the characters (Latin-1) and the limit of 32 that `title` and `author` have. Without it the fixed text of today stays. `songs` cannot have their own. Other formats get it where they have a place for it, or name it as lost.
- A length in beats is a number or `a/b` with whole numbers, `b` above 0. YAML reads `1/12` as text, so no quotes are needed. This holds for `row`, `swing_unit`, `delay_beats`, `hold_beats`, `fermata`, `length_beats`, `filter_env.speed`, the beats of `filter_mod` (also in `"+300 over 4/3 beats"`), and for the positions `beat` and `at_beat`. Ranges stay. Counts for each beat (`rate` of a roll) are not lengths and stay numbers.
- A number keeps its meaning of today. 0.333 as `length` is a third; as `fermata` it is 0.333. A fraction is exact in both.

## Default

Every field is absent by default, and the program then does what 1.8 does. Scores of 1.7 and 1.8 compile to the same bytes. A score whose header changes from 1.8 to 1.9 does so too.

## Validation

**Versions.** `sidsource: 1.9` or `"1.9"`. A field of 1.9 in an older score is refused at its place: `$.voices[0].patterns.a.groove[2].set: set on a new note needs sidsource: 1.9; change the version in the first line`. A 1.7 score that uses fields of 1.8 and 1.9 gets the message for 1.9. Libraries have the rule of 1.8: a library may be older than the score. Older programs refuse 1.9 with their list of versions.

**In the program.** Every test for the text `1.8` becomes "1.8 or later", and the two functions that look for newer fields get a counterpart for 1.9. This is the first step of the work, before any field.

**In the contract.** The schema gets 1.9 in `languageVersion` and the new fields. `language-fields.json` gets each new field under `extensions` with its record, and a new entry under `changes`; its baseline of 1.8 stays. In `sidsource.md` each new field has "since 1.9" and stands in a list "Fields of 1.9", as those of 1.8 do.

## Cost

All numbers are estimates, except those of 0001 and 0002 in their prototype. Each part adds its bytes only to a score that uses it.

| Part | Bytes | Cycles a call, at most |
| --- | --- | --- |
| `tables_end` | 90 measured; 20 more for the other values | 225 measured in the mean; 240 |
| `pitch_moves` | 76 measured | 68 measured in the mean |
| filter table | 60 | 25 |
| envelope step | 45 | 45 for each voice |
| `set`, `late` | 0 to 90 | 0 |
| vibrato, slides | 105 | 45 for each voice |
| key tracking | 50 and the curves | 75 for each voice |
| tempo of a pattern, copyright, fractions | 0 | 0 |
| all | about 540 | about 800 on one SID |

The worst case is three SIDs with every part on every voice: about 2,000 cycles more in a call. That is a tenth of a PAL frame, and four tenths of the time of a call at `speed: 4`. A game build has to count this in its budget. The program already refuses a score that measures too slow; this check has to cover the new parts.

### Steps of the work

| Step | Content | Files beside tests, schema and specification | After | Model |
| --- | --- | --- | --- | --- |
| A | Version 1.9, `copyright`, fractions | `sidsource.ts`, `sidsource18/expand.ts`, `sidsource18/expression.ts`, header in `sidSourceCompiler.ts` | | Sonnet |
| B | 0001 and 0002 | `sidsource16/player.ts`, `sidsource16/tables.ts`, compiler | A | Opus |
| C | 0006 and 0009 | parser, `sidsource18`, compiler; no player code | A | Opus |
| D | 0004 | `player.ts` filter part, `tables.ts` | B | Opus |
| E | 0005 | `player.ts` wavetable part, `tables.ts` | B | Sonnet |
| F | 0007 | `player.ts` pitch part, compiler | B | Opus |
| G | 0008 | `player.ts` output part, `tables.ts` | D | Opus |
| H | Text reader and writer, importers, exporters, lint | `interchange/` | the part each needs | Sonnet |
| I | 0010: trace in the emulator, then player, then tools | `wasm`, new files, `sidFm.ts` | all | Opus |

B and C can run side by side, and H can follow each part. D, E and F change different parts of one player file and the same list of table fields, so they are merged one after the other. The schema, `language-fields.json` and the list of fields change in every step; each branch writes them last, after it has taken over the main branch. In each step the songs are measured with and without the part, and a part that shows no gain is not accepted.

## Decision

One version with all parts, each with its own record, so that the maintainer can accept or refuse each. No part needs another in order to have a meaning. Without 0001 the parts 0002 and 0004 bring few songs to the limit.

- **Each part in a version of its own:** every release reads two versions ([ADR-0008](../adr/0008-language-versions.md)), so scores would lose their version after two parts.
- **A mode "like a tracker" in the header:** the text would no longer say what sounds (ADR-0001).

For the maintainer:

1. **Versions that are read.** ADR-0008 says: "A release reads the current language version and may read the one before it." Version 1.9 would end version 1.7, which the importers write today. Record 0021 proposes to read 1.7, 1.8 and 1.9.
2. **FM and the next number.** YAML reads `1.10` as 1.1. A version after 1.9 needs quotes or the number 2.0. So FM either belongs to 1.9, which then waits for it, or to a version with one of these. Recommended: release 1.9 without FM.
3. **Gain.** ADR-0005 asks for a proven benefit. The parts 0004 to 0009 have a count of songs and no prototype. They stay "Proposed" until step B to G has measured them.

## Known weak points

Seen by the author, against the ten points of the adversarial review.

- **Compatibility.** The many tests for the text `1.8` are a risk: one that is missed makes a 1.9 score behave like 1.7. The scenario "only the header changes" has to run over all committed scores.
- **Ambiguity.** A song that loops with `continue` or `grow` has no single state at the loop target. Rows 24, 26, 37 and 38 of the matrix are derived from the rules of today and were not traced.
- **Two words for one thing.** `rate` and `period` name the same property with different rounding. `{ add: 0, frames: n }` is the `delay` of a pulse table, and the filter table has the word. `hard_restart` is a field and a value of `tables_end`. `late` counts calls and `delay` frames.
- **Near to one tracker.** `key_track` and `grow` have demand from one tracker, `direction` too. `key_track` for SID-Wizard has steps, so a converted instrument has up to 32 points and is hard to read.
- **Necessity.** Exact without the extension, but longer: envelope step (two entries for each hit), key tracking (an instrument for each pitch), slide `delay` (two entries), tempo of a pattern (a length on each entry). A filter change on a new note can often be written with `with`. These parts rest on [ADR-0004](../adr/0004-readable-text.md), and ADR-0005 asks that the current language "cannot match existing songs precisely". The reviewers should decide whether length counts.
- **Evidence.** Numbers come from importers that have defects of their own. The count of key tracking includes unused instruments. The SID-Wizard and SID Factory II numbers count fields in decoded songs; the sound with and without them was not compared.
- **Sufficiency.** 171 of 288 songs stay below 99.5 % with 0001 and 0002; 168 of them wait for the pauses of the pulse table. This version alone does not reach the limit for them.
- **Cost.** The estimates are not measured, and the sum at `speed: 4` is high.
- **Cannot be corrected later:** the rounding rule of `period` and where its swing begins; `set` before the first table step on a new note; a grid that starts again in each pass of a pattern; the curve of `key_track` in semitones with this rounding; the direction of `level` in FM.
