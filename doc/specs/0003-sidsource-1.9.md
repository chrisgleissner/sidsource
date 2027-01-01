# 0003. SIDSource 1.9: what the version adds, and how its parts work together

Date: 2027-01-01

Status: Proposed

Decision record: [ADR-0021](../adr/0021-sidsource-1.9.md)

## Need

Songs of trackers need several constructs that SIDSource 1.8 does not have. Built one by one they would get different words, units and orders. This spec lists the known gaps, decides each, and defines one mechanism for all parts. The other specs refer to it and do not repeat it.

Summary:

- **In 1.9:** [0001](0001-tables-until-the-next-attack.md) `tables_end`, [0002](0002-pitch-rests-on-the-row.md) and [0011](0011-pause-of-a-pulse-table.md) `row_pause`, [0004](0004-filter-tables-that-go-on.md) filter tables that go on, [0006](0006-changes-on-every-entry.md) `set` and `late` on every entry, [0007](0007-exact-vibrato-and-late-slides.md) exact vibrato, [0008](0008-key-tracking.md) key tracking, and four small parts defined here: copyright line, lengths as fractions, rows of a part of a frame, and what `set` does with filter fields that it does not name.
- **Not in 1.9:** an envelope in a wavetable step ([0005](0005-envelope-in-a-wavetable.md)), a tempo for a pattern ([0009](0009-tempo-of-a-pattern.md)), `pause` in an entry (0011), `delay` of a slide and `grow` and `direction` of a vibrato (0007). SIDSource 1.8 or another part says each of them, and the gain in readability is below the limit of [ADR-0030](../adr/0030-readable-text-can-justify-an-extension.md).
- **FM voices** ([0010](0010-fm-voices.md)) come in the version after 1.9, by decision of the maintainer.
- Nothing is accepted or built, except prototypes of 0001, 0002 and 0011. They differ from these specs where the specs say so.
- Two decisions are for the maintainer: see [Decision](#decision).

## Songs

The sample of GoatTracker songs in an exact model has 336 songs. Earlier numbers come from 288 of them, because 48 songs were left out without a reason; numbers that were not counted again say "of 288". GT: 240 converted or 323 decoded GoatTracker songs. SW, SF2: 117 and 65 decoded songs of SID-Wizard and SID Factory II. The numbers are needs and not gains, and a song can have several.

### Gaps of the language

| Gap | Songs | Decision |
| --- | --- | --- |
| Tables go on after the gate closes | 245 of 288 | `tables_end`, 0001 |
| Pulse or filter table stops in the restart only | 113 and 84 of 117 (SW); 62 of 74 (SF2) | `tables_end` with a mapping, 0001 |
| Pitch rests in the first call of a row | 65 pass without, 117 with it, of 288 | `tempo.row_pause`, 0002 |
| Pulse table rests in one call of each row | 335 of 336 pass with both pauses; without them 134 | `row_pause` of the table, 0011 |
| Pulse table rests once at a place in the notes | the same songs; 233 of 322 texts hold such a place | a jump into the rest of the table, 0011. `pause` is left out |
| Pulse table goes on across an attack | 40 of 336 fall below the limit without it | `pulsetable: continue`, 0011 |
| Rows of a part of a frame | 11 of 336 | a fraction in `tempo.frames`, [below](#times-rows-and-lengths) |
| Filter table from the present values | 47 of 240 (GT) | `continue`, 0004 |
| Filter table one call after the gate | 9 of 20 (model) fall below 99.5 % by this alone | `delay`, 0004 |
| Cutoff runs through the end of its range | 6 of 240 (GT) | `wrap`, 0004 |
| Table step without a filter mode | 10 of 323 (GT), 2 of 117 (SW) | `type: none`, 0004. `set` can say it in 1.8 |
| Filter or volume change on a new note | 55 and 33 of 323 (GT) | `set` there, 0006 |
| The same on a rest or before the first note | 36 of 323, 27 of 240 (GT) | `set` there, 0006 |
| Rest that begins before its pattern | 80 of 240 (GT) | `late` on rests, 0006 |
| Vibrato period in calls | 102 of 240 (GT) | `period`, 0007 |
| Vibrato above 12 Hz | 42 of 323 (GT), 20 of 117 (SW) | `period`, 0007 |
| Vibrato to one side | 12 of 117 (SW) | `rise`, 0007 |
| Vibrato that grows | 11 of 117 (SW) | `fade` with `period`, 0007 |
| Key tracking | 60 of 117 (SW) play a note with it | `key_track`, 0008 |
| Copyright line | 231 of 231 (GT) | `copyright`, here |
| Lengths in beats as fractions | every text with twelfths of a beat | fractions in all places, here |
| Filter step or vibrato, volume or table command in a wavetable | 1, 1, 2 and 2 of 240 (GT) | not added: too few songs. The importer names the loss |
| Envelope in a wavetable | 15 of 336, 16 of 323 (GT) | not added: 1.8 says it with a tie. See 0005 |
| Released gate that opens again without an attack | 5 of 65 (SF2) | open: no form is proposed. A tie with `set: { gate: false }` in place of the rest, and `gate: true` later, is exact when the importer sees both |
| Slide under a wavetable that sets the pitch | 17 of 65 (SF2) | open: whether the slide adds to the pitch of the table was not measured in that player |
| Pause in the call that reads an event (DMC, Music Assembler, Future Composer) | no song counted | not added: no importer reads these formats |
| FM sound | 17 of 61,722 files of HVSC | 0010, later. Samples, rhythm and changes of operators in a note are open there |

### Limits and defects of the player

They need no new text. Each is a correction inside the player or the compiler.

| Limit | Songs |
| --- | --- |
| A running filter table ignores `filter_mod` and the section offset. The specification says `clamp(table value + filter_mod offset + section offset)`. Correct this before 0004 and 0008 are built, as a named defect of [ADR-0007](../adr/0007-existing-scores.md) | not counted |
| A glide of more than 255 calls is refused | 13 of 337, 9 of 240 |
| A vibrato with `rate` and `depth_reg` has a period of a multiple of four calls | stays, because of ADR-0007; `period` is exact |
| B7 is refused on PAL, also when `tuning.registers` gives it a value | 4 of 240 have a note out of range |
| A grid outside 30 to 900 BPM is refused | 12 scores (SF2). The limit has no reason in the player; the importer can choose another `row` until it is removed |
| `call_rate` together with `songs` is refused | not counted |

The specification says that a score has at most 255 steps for each kind of table. This is out of date: a score with 4,000 pulse steps in 16 tables compiles. Only one table is limited to 255 steps. Numbers in older reports that count songs "over 255 steps" used the total.

### Defects of the importers

The language has the construct already.

| Reported as lost or written at length | Construct |
| --- | --- |
| Rows that change their length in the song (91 of 336) | a section with its own grid. In 73 of them all voices change together and loop together; see 0009 |
| Slide or glide one call late (30 and 26 of 240) | `with: { slide }` on the note moves from call 1. The importer writes the slide in a tie behind the attack |
| Pulse loop that does not fit the rows (22 of 240) | not needed with `row_pause` |
| Vibrato inside an arpeggio, slide in a wavetable, vibrato around a fixed pitch (13, 14, 19 of 240) | `add` steps with a loop |
| Tempo of the second pass differs (6 of 240) | write the first pass and the loop as two parts, with `loop_to` |
| Waveform set while a wavetable runs (4 of 240) | `set.wavetable` with a step of this waveform |
| Filter on and no voice routed (51 of 240) | `route: []` |
| Commands beside a note, envelope or table changes of a held note | `with`, `set` |
| Wavetable pitch above the highest note (9 of 240) | `reg` |
| Loop into another subtune (2 of 117 SW) | the order list of the other song behind the own one, and `loop_to` |
| Tempo change inside a bar moved to the next bar line (MUS) | a section that ends there |

`{ note: C4, legato: true }` after a slide differs from the specification in 52 of 240 songs. This is examined apart from 1.9.

### Left out

| Left out | Reason |
| --- | --- |
| Free register writes | [ADR-0006](../adr/0006-no-register-lists.md) |
| Slides in cents | `add` writes each song exactly, see 0007 |
| CheeseCutter's pulse table in the second restart call | [ADR-0001](../adr/0001-common-language.md): a rule of one player |
| External input through the filter (17 of 323) | nothing is connected to the input, so no sound is lost. A SID with a connected input is not covered |
| Names of instruments, comments of patterns | no sound. YAML comments hold them |

## What was tried

Each spec says why the existing text is not enough. For the parts that are defined here:

- **Copyright.** The program writes a fixed text into the field "released" of a SID file. 1.8 refuses `copyright`.
- **Lengths.** `length`, `len` and `bend.beats` take `"1/12"` in 1.8. `tempo.row`, `swing_unit`, `delay_beats`, `hold_beats`, `fermata`, `length_beats` and the beats of a filter movement take a number only. A writer has to write `row: 0.08333333333333333`.
- **Rows of 7 calls at speed 2.** `tempo.frames` takes whole frames. A number tempo puts the notes near the right calls, and it has no rows for `row_pause`.
- **`set: { cutoff }`.** See [below](#filter-fields-that-set-does-not-name).

## Scenarios

```gherkin
Scenario: a field of 1.9 in an older score
  Given a score with sidsource: 1.8 and tables_end in an instrument
  Then it is refused with "$.instruments.lead.tables_end: tables_end needs sidsource: 1.9; change the version in the first line"

Scenario: an older score keeps its errors too
  Given a pattern that begins with { note: "~", set: { volume: 9 } } in a score of version 1.7 or 1.8
  Then the compile error is that of today

Scenario: only the header changes
  Given any committed score of version 1.8
  When its first line says 1.9
  Then it compiles to the same bytes

Scenario: a fraction is the number
  Given tempo { frames: [1], row: 1/12 } in one score and row: 0.08333333333333333 in another
  Then both compile to the same bytes

Scenario: rows of half a frame
  Given speed 2, tempo { frames: [7/2] } and slide { add: 10 } with row_pause { pitch: 0 }
  Then the distance from the note in calls 0 to 8 is 0, 10, 20, 30, 40, 50, 60, 60, 70
  And at speed 1 the score is refused with "tempo.frames: 7/2 frames are 3.5 player calls; a time needs a whole number of calls"

Scenario: set changes only what it names
  Given a voice 2 with a band-pass table that adds 8 in each call, and voice 1 without a filter table
  When voice 1 has a tie with set: { cutoff: 600 } while the cutoff is 456
  Then the next values are 608 and 616, still band-pass and voice 2
  And with sidsource: 1.8 they are 600 and 600, without a mode and without a voice, as today

Scenario: the copyright line
  Given copyright: 2027 Example Label
  Then the field "released" of the SID file is "2027 Example Label"
  And the player has the same bytes as without it
```

Each row of [the matrix](#what-happens-together) with numbers needs a test too.

## Text

Three songs that use the parts. Without the fields of 1.9 they compile with SIDSource 1.8. With them they have never been played.

**A dance track.** The bass opens with the pitch, the sweep of the lead is tied to the rows, and the last section is faster.

```yaml
sidsource: 1.9
title: Last Tram
copyright: 2027 Example Label
tempo: { frames: [6], row: 1/4, row_pause: { pitch: 0 } }
instruments:
  drum: { waveform: pulse, adsr: [0, 9, 0, 0], wavetable: [{ wave: noise, note: C6, frames: 2 }, { wave: pulse, note: G2 }] }
  bass:
    waveform: saw
    adsr: [0, 8, 8, 4]
    filtertable: [{ cutoff: 260, resonance: 11, key_track: { C2: 0, C4: 320 } }, { add: 18, frames: 30 }]
  lead:
    waveform: pulse
    adsr: [1, 9, 9, 6]
    pulsetable: { row_pause: 2, steps: [{ set: 700 }, { add: 24, frames: 60 }, { add: -24, frames: 60 }] }
    tables_end: { pulsetable: hard_restart }
    vibrato: { depth: 0.25, period: 6, delay: 10 }
voices:
  - id: 1
    instrument: lead
    patterns:
      tune: { length: 1/4, groove: ["E4 ~ G4 ~ A4 ~ ~ ~", "G4 ~ E4 ~ D4 ~ ~ ~"] }
      turn: { length: 1/4, groove: "E4 G4 A4 C5 D5 C5 A4 G4 E4 G4 A4 C5 D5 C5 A4 G4" }
  - id: 2
    instrument: bass
    patterns:
      walk: { length: 1/4, groove: ["A1 - A2 - G1 - G2 -", "E2 - E3 - C2 - D2 -"] }
      turn: { length: 1/4, groove: "A1 A2 A1 A2 G1 G2 E2 E3 A1 A2 A1 A2 G1 G2 E2 E3" }
  - id: 3
    instrument: drum
    patterns: { beat: { length: 1/4, groove: "C4 - - - C4 - C4 - C4 - - - C4 - - C4" } }
timeline:
  - { bars: 2, layers: { v1: tune, v2: walk, v3: beat } }
  - { bars: 1, tempo: { frames: [4], row: 1/4, row_pause: { pitch: 0 } }, layers: { v1: turn, v2: turn, v3: beat } }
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

**A short piece for effects.** An alarm above its note, a dive whose filter starts two calls late, and a filter that one voice changes for another.

```yaml
sidsource: 1.9
title: Airlock
tempo: { frames: [7, 5], row: 1/4 }
instruments:
  alarm: { waveform: pulse, adsr: [0, 0, 15, 4], vibrato: { depth_reg: 40, period: 8, rise: 4 } }
  dive:
    waveform: saw
    adsr: [0, 10, 10, 6]
    slide: { add: -60 }
    filtertable: { delay: 2, wrap: true, steps: [{ cutoff: 1800, type: bandpass, resonance: 12 }, { add: 24, frames: 90 }] }
  tick: { waveform: noise, adsr: [0, 3, 0, 0] }
voices:
  - { id: 1, instrument: alarm, patterns: { a: { length: 2, groove: ["A4 -"] } } }
  - { id: 2, instrument: dive, patterns: { a: { length: 2, groove: ["C6 C5"] } } }
  - id: 3
    instrument: tick
    patterns:
      a: { length: 1/2, groove: [C5, "-", C5, { note: "-", set: { resonance: 15, volume: 9 } }, C5, "-", C5, { note: "-", set: { volume: 15 } }] }
timeline:
  - { bars: 4, layers: { v1: a, v2: a, v3: a } }
```

## Meaning

This section is the only place that defines times, states and the order of a call. It was written as an executable model, which computed every number in the specs of 1.9. The model was compared with the compiler of 1.8 for what both have: 260 random scores with filter and pulse tables, hard restarts, `gate_off`, `late`, legato notes, slides, vibrato and two voices gave the same registers in every compared call.

### Words

| Word | Idea | Where |
| --- | --- | --- |
| `row_pause` | the movement stands still in one call of each row: `n` calls before the next row, 0 is the first call | `tempo` for the pitch, pulse table |
| `delay` | frames until something starts | vibrato (1.8), filter table |
| `continue` | go on with what is there | pulse table (1.8), filter table; `pulsetable: continue` for the whole table |
| `wrap: true` | count through the end of the range | pulse table (1.8), filter table |
| `set` | change in an entry | every kind of entry |
| `late` | player calls by which an entry moves | every kind of entry |
| `tables_end` | event that ends a table | instrument |

A field of an instrument is taken over by `extends` and replaced by `with` as a whole, as today. Table steps are lists: a later list replaces the earlier one.

### Times, rows and lengths

**Frames.** Every new time (`delay` of a filter table, `period` and `rise` of a vibrato) and each value of `tempo.frames` is a number of frames or a fraction such as `1/2`. Multiplied by `speed` it has to be a whole number of player calls. So one call at `speed: 2` is `delay: 1/2`. `late` and `row_pause` count player calls, as `late` does today.

**Rows.** A row is one step of the frame grid that the voice plays at that moment. A section, a track and a song can have a grid. `row_pause` is not taken over from another grid. A row that has `n` calls or fewer, or one call only, has no pause. If no row of the grid can have the pause, the score is refused.

**Three clocks.** Every time uses one of them:

| Clock | What counts on it |
| --- | --- |
| Every call | steps of all tables and their `frames`, `delay` of a filter table, `gate_off`, `hard_restart`, `late`, everything in beats |
| Calls in which the pitch moves | `delay`, `period`, `rise` and `fade` of a vibrato, `slide`, `portamento`, `glide`. Without `row_pause` these are all calls behind the first call of a note |
| Calls in which the pulse table moves | with `row_pause`: the steps of this table, so they take longer |

So with rows of 4 calls and `row_pause: { pitch: 0 }` a vibrato with `delay: 4` leaves the note in call 6, and a filter table with `delay: 4` starts in call 4.

**Lengths in beats** are a number or `a/b` with whole numbers, `b` above 0. YAML reads `1/12` as text, so no quotes are needed. New in 1.9 for `row`, `swing_unit`, `delay_beats`, `hold_beats`, `fermata`, `length_beats`, `filter_env.speed`, the beats of `filter_mod`, `beat` and `at_beat`. `length`, `len` and `bend.beats` take a fraction in 1.8 already; they are not tied to a version. Counts for each beat (`rate` of a roll) stay numbers. A number keeps its meaning of today: 0.333 as `length` is a third, as `fermata` it is 0.333.

### The states of a filter table

| State | Meaning |
| --- | --- |
| pending | the note has started, the `delay` is not over |
| running | takes steps and drives the filter |
| shadowed | takes steps, another table drives the filter |
| frozen | takes no steps and holds its values (`hard_restart` in `tables_end`, or the steps are over) |
| ended | gone |

- **Who drives.** The table that started last. If two start in one call, that of the higher voice. Running and frozen tables can drive; pending ones cannot.
- **What is sampled.** `continue` takes cutoff, resonance, mode and routing of the driving table at the end of the call before, without any offset. All tables that start in one call get the same sample.
- **The remembered filter.** When no table drives the filter any more, the SID gets the values of today. The last cutoff, resonance, mode and routing are remembered for `continue` and `set`. Before the first filter change of a song they are 1024, 8, low-pass and no voice.
- **While a table is pending** the filter does what it would do without the new note: an older table of the same voice goes on, and a frozen one stays frozen.
- **Cancelling.** The first call of the next hard restart or the next attack of the voice, and `set.filtertable`, end a pending table. A rest does not.
- **Release** is an event of the score: a rest, `gate_off`, or the first call of a hard restart. `set: { gate: false }` and `gate: false` in a table step close the gate and are no release.
- `delay`, `continue` and `wrap` belong to the start of a table. A jump to a table with another `wrap` is refused, as for pulse tables today. A jump starts no new `delay`.

### The order of a call

1. Releases and first calls of hard restarts, for all voices. Tables end or freeze, pending tables are cancelled, and then it is decided which table drives the filter.
2. Attacks and delayed starts.
3. `set`, in the order of the voices. The higher voice wins. `set.filtertable` starts a table here and supersedes the one of the instrument.
4. Every running table takes its step, unless this is its pause.
5. The pitch moves, unless this is the first call of the note or its pause.
6. Offsets. For a filter table: table value + `key_track`; with `wrap` this sum wraps. Then `filter_mod` and the section offset are added, and the result is limited once to 0..2047. For a pulse table: table value + `key_track`, wrapped or limited to 0..4095.
7. Register writes, with the transitions, the order and the gaps that `player` sets today. The values at the end of a call are not enough: two writes of a control register can start a note, and one does not.

A player may do the work in another order when every write in step 7 is the same.

### Filter fields that `set` does not name

Today a `set` with a filter field on a voice without a filter table takes the filter away from the table that drives it, and sets the fields that it does not name to cutoff 1024, resonance 8, no mode and no voice. So `set: { cutoff: 600 }` switches the filter off.

With `sidsource: 1.9`, `set` changes only what it names:

- It acts on the own filter table of the voice if there is one, else on the table that drives the filter, whichever voice it belongs to, else on the remembered filter, which then belongs to the SID and stays until a table starts.
- While the own table is pending it is an error: `the filter table of this note starts later, so set has nothing to change; write the value into its first step`.
- A `set` never changes the owner of a filter that a table drives.

| Text | Header 1.8 (today) | Header 1.9 |
| --- | --- | --- |
| Voice 2 drives with 456, band-pass, +8 a call. Voice 1: tie with `set: { cutoff: 600 }` | 600, 600; no mode, no voice | 608, 616; band-pass, voice 2 |
| No table. Tie with `set: { cutoff: 600 }` | 600, no mode, no voice | 600, low-pass, no voice. Without a routed voice nothing is heard; the lint names it |
| No table. Tie with `set: { cutoff: 600, type: lowpass, route: [1] }` | the same with both headers | |

A score with an older header keeps its bytes. No committed score has such a `set`, so raising the header changes none of them. It can change a converted text: 67 of 322 texts of the sample change filter fields in an entry, and how many of them do so without a table of their own was not counted. [ADR-0008](../adr/0008-language-versions.md) asks for version 2.0 when a meaning changes. Record 0021 therefore asks for an exception. Without it, 1.9 refuses a tie or a legato note that changes the filter without a table of its own and does not name all four fields.

### What happens together

Values are from the model; the numbers are cutoffs unless another unit is named. "Refused" means an error with the place.

| No. | Combination | Result |
| --- | --- | --- |
| 1 | `tables_end` + a wavetable `gate: false`, or `set: { gate: false }` | No release, so no table ends |
| 2 | `tables_end: { wavetable: next_attack }` + an older filter table of another voice | At the release the older table gets the filter back, as today. Only `filtertable` changes this |
| 3 | `tables_end: { filtertable: next_attack }` + an older table | After the release it goes on: 872, 868, 864 and not the 528 of the older one |
| 4 | `filtertable: hard_restart` + the table is shadowed | It freezes too. If it gets the filter back it holds its value |
| 5 | `delay` + a rest before its end | The table still starts |
| 6 | `delay` + hard restart or attack before its end | It does not start |
| 7 | `continue` + `delay` | 456, then 464 (the old table moves), then 456, 448 |
| 8 | `filtertable: hard_restart` + `continue` and `delay` of the next note | 440 in the restart and in call 0, then 432 |
| 9 | `continue` + `set.cutoff: 500` on the same new note, first step `add: 10` | 510: `set` acts after the start and before the step |
| 10 | `set` with filter fields + `delay` on one note | Refused, see above |
| 11 | `set.filtertable` + `filtertable` of the instrument | That of `set` runs |
| 12 | `route` or `voice3_off` + `set.filtertable` in one `set` | Refused, as today |
| 13 | `key_track` + `continue` | The value without the offset goes on |
| 14 | `wrap` + `key_track` +20 + section offset -30, table 2040 | 0: 2060 wraps to 12, then 12 - 30 is limited |
| 15 | `key_track` +200 + section offset -300, table 2000 | 1900: one limit at the end |
| 16 | `key_track` + `portamento`, `slide`, `vibrato`, `bend`, `arp` | The written note with its transposition counts, before these expand it |
| 17 | `key_track` + `delay` | The old table keeps the note that started it until the new table starts |
| 18 | `row_pause` of the pitch + `bend` | Refused: `bend counts beats; with tempo.row_pause write slide or portamento: { add }` |
| 19 | `row_pause` of the pitch + `row_pause` of a pulse table | Independent, each with its own number |
| 20 | `row_pause` + `late` | The rows stay. A note with `late: 1` rests in the same calls as one without |
| 21 | `row_pause` + a section or a track with its own grid | The rows of that grid count |
| 22 | `row_pause` + a number tempo or a ramp | Refused: there are no rows |
| 23 | `row_pause` + the call in which the table starts | The first step acts |
| 24 | `pulsetable: continue` + `tables_end: next_attack` before it | 608, 624 in the restart, then 640, 656 behind the attack |
| 25 | `period` + `rate` of the note on top of an instrument | The note replaces `period` and `rise`; then the result is validated |
| 26 | `rise` + `fade` | Refused, unless `rise` is a quarter of the period rounded down to a call |
| 27 | `late` on a rest + `gate_off` of the note before | The earlier of both closes the gate |
| 28 | `late` + `set` in the entry | The change moves with the entry |
| 29 | `set` + `chord`, `hit`, `with`, `roll`, `ratchet` | Once, at the start of the entry |
| 30 | `set` on a rest after a rest | Filter and volume change. No register of the voice is written |
| 31 | `type: none` + `global_table` | Refused, as every filter field there |
| 32 | vibrato and slide fields + digi and sampler voices | Refused with the message of today |
| 33 | `tables_end: release` written out | The same bytes as without the field |

Rows that the model cannot decide, because it has one SID and no copies. Each has a proposal and stays open until a prototype shows it:

| Open point | Proposal |
| --- | --- |
| `set.volume` + section `volume` or a ramp in the same call | as on a tie today |
| `set` + `echo`, `follow` on another SID, or `unison` over two SIDs | each copy changes the SID on which it plays. This is what a `follow` voice does in 1.8 on a tie |
| A copied rest before the first note of the copy | acts as a rest |
| `hit` + `tables_end` | the instrument that gives a table also gives its `tables_end` |
| Loop of a song or track | the state goes through the loop: remembered filter, running tables, and the rows start with the grid |
| Loop back to a step before the first `key_track` | the curve stays, as `resonance` does |

Left out because no counted song needs it: `echo` and `follow` in tracks, `swing` with a frame grid, `fade` beside a vibrato to one side.

### Copyright

`copyright` is a text at the top level. It is the field "released" of the SID file. Without it the fixed text of today stays. `songs` cannot have their own. Characters and limits are those of `title` and `author`: Latin-1, 32 characters in versions 2 to 4, and longer text is cut with a warning. Version 5 packs the three texts into 96 bytes together. If they do not fit, `copyright` is shortened first, then the author, then the title, each with a warning. Other formats take it where they have a place, or name it as lost.

## Default

Every field is absent by default, and the program then does what 1.8 does. Scores of 1.7 and 1.8 compile to the same bytes. A score whose header changes to 1.9 does so too, except one with a `set` of filter fields on a voice without a filter table; no committed score has one.

## Validation

**Versions.** `sidsource: 1.9` or `"1.9"`. A field of 1.9 in an older score is refused at its place: `$.voices[0].patterns.a.groove[2].set: set on a new note needs sidsource: 1.9; change the version in the first line`. Forms that an older version refuses at compile time keep that error. Libraries have the rule of 1.8: a library may be older than the score, and its rules are those of its own header. Older programs refuse 1.9 with their list of versions.

**In the program.** Every test for the text `1.8` becomes "1.8 or later", and the two functions that look for newer fields get a counterpart for 1.9. This is the first step of the work.

**In the contract.** The schema gets 1.9 in `languageVersion` and the new fields. `language-fields.json` gets each new field under `extensions` with its record. In `sidsource.md` each new field has "since 1.9".

## Cost

Estimates, except those of the prototypes. Each part adds its bytes only to a score that uses it.

| Part | Bytes | Cycles a call, at most |
| --- | --- | --- |
| `tables_end` | 90 measured; 20 more for the other values | 225 measured in the mean |
| `row_pause` of the pitch, of pulse tables | 76 and 86 measured | 105 and 93 measured in the longest call |
| filter table | 60 | 25 |
| `set`, `late` | 0 to 90 | not estimated |
| vibrato | 60 | 30 for each voice |
| key tracking | 50 and the curves | 75 for each voice |
| copyright, fractions | 0 | 0 |

The sum says little, because the peaks of the parts fall into different calls. Before a part is accepted, its cost is measured on one fixture: three SIDs at `speed: 4`, nine attacks in one call, every part on every voice, as a game build with `--max-cycles`. A 1.8 score of this kind has a peak of 14,135 cycles already, and the time of a call at speed 4 is 4,914. Baseline, difference, peak and mean are reported separately.

### What the product gate has to show

For each part: real songs converted with and without it and compared with the original player, the figures of [ADR-0004](../adr/0004-readable-text.md), the bytes of all committed scores and game builds, and a broken version that has to fail.

| Part | Measurement | Broken version that has to fail |
| --- | --- | --- |
| `tables_end` | match of the 245 songs | the tables stop at the release; `hard_restart` treated as `next_attack` |
| `row_pause` | match, and the calls without movement in the register trace | the pause one call later; the rows of the song used for a track |
| `pulsetable: continue` | the 40 songs | the table starts again at the attack |
| filter `continue`, `delay` | the 47 and 9 songs | sample after the step of the call; old table stopped in the delay |
| `wrap`, `type: none` | the 6 and 12 songs | limited at 2047; low-pass instead of none |
| `set`, `late` | the 55, 33, 36 and 80 songs | unnamed fields set to the values of 1.8; the change one call late |
| `period`, `rise`, `fade` | the register values of 102, 12 and 11 songs | first rise rounded up; limit to multiples of four |
| `key_track` | the 60 songs, with lines and characters | the note after the slide used; offset stored in the table |
| fractions, copyright | bytes equal to the decimal form; the field in the file | the fraction rounded to 1/16; the fixed text kept |

Explicit default values (`tables_end: release`) are compared with the absent field and with another value in the same fixture, so that a field that is ignored cannot pass.

### Steps of the work

| Step | Content | After |
| --- | --- | --- |
| A | version 1.9, `copyright`, fractions, rule of `set` | |
| B | 0001, 0002, 0011 | A |
| C | 0006: parser and compiler | A |
| D | filter offsets corrected, then 0004 | B |
| E | 0007 | B |
| F | 0008 | D |
| G | text reader and writer, importers, exporters, lint | the part each needs |

D and E change different parts of one player file, so they are merged one after the other. The schema, `language-fields.json` and the list of fields change in every step.

## Decision

One version with all parts, each with its own record, so that the maintainer can accept or refuse each. Parts 0002 and 0004 bring few songs to the limit without 0001.

- **Each part in a version of its own:** scores would lose their version after two parts.
- **A mode "like a tracker" in the header:** the text would no longer say what sounds (ADR-0001).
- **A second unit for times (`calls` beside `frames`):** a fraction of a frame says the same and works at every speed.

Decided by the maintainer: 1.9 reads 1.7, 1.8 and 1.9; FM comes in the version after 1.9; a clearly shorter, more readable text also counts as a reason for an extension.

Open for the maintainer:

1. **The limit of readability** in ADR-0030: 10 % fewer lines in the median. Two parts lie just below it: `pause` (8.8 %) and the envelope in a wavetable (9.6 %). A limit of 5 % would take both in.
2. **The rule of `set`**, which needs an exception to ADR-0008.

YAML reads `1.10` as 1.1. The version after 1.9 needs quotes or the number 2.0.
