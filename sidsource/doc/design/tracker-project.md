# Tracker project model

A conversion from one tracker format to another passes a `TrackerProject` from the reader of the source to the writer of the target. The SIDSource score is still produced for `--keep-score`, for the metrics and for every other format, but a tracker writer no longer has to rebuild patterns, instruments and commands from it.

```
source file -> parser -> TrackerProject -> planner (classification) -> target writer
                      -> SIDSource score   -> all other formats
```

The existing importers and exporters stay. A format uses the project path to itself when it provides `readProject` and `writeProject` of `FormatDefinition`; a pair of different formats keeps the score path until it is listed for translation (see Translation). GoatTracker (`project/goattracker.ts`), SID-Wizard (`project/sidwizard.ts`), CheeseCutter (`project/cheesecutter.ts`) and SID Factory II (`project/sf2.ts`) are on the project path. A reader returns no project for a file that it does not cover, which then takes the score path. A score as source uses the score path, as before. A voice limit below the number of channels of the source uses the score path.

## Rules

1. **Nothing is rounded by a reader.** Values stay in the unit of the source: register deltas, player calls, table positions, raw control bytes. The writer decides how to express them.
2. **Nothing is dropped silently.** What the model has no field for goes to `extras` with the element it belongs to, and the planner classifies it.
3. **Identity and sharing are kept.** Patterns, instruments and tables have an id, and everything refers to ids. Unused ones are included.
4. **All subtunes are included.**
5. **Times are numbers of player calls**, counted from the start of the row or note, never seconds, beats or compare values of a player. A count or a rate of a part that runs once a frame (`advance`) counts the runs of that part.
6. The model does not refer to a target format and holds no choice made for one.

## Model

A `TrackerProject` holds `source`, `texts` (with the raw bytes), `clock` and `sidModels` when the file stores them, `sids`, `callsPerFrame`, `advance`, `rules`, `subtunes`, `patterns`, `instruments`, `tables` and `extras` (each with its element and, where it has one, subtune and channel). Patterns, instruments and tables have ids, and everything refers to ids. A writer of the same format uses the bytes in `origin` for an unchanged element; a writer of another format must not read them.

Values are given for GoatTracker 2.77 (GT), SID-Wizard 1.97 (SW), CheeseCutter 2.10 (CC) and SID Factory II driver 11 (SF2). `-`: the player has no such thing. `?`: not yet read from the player. A call is one call of the play routine, and call 0 of a row or a note is the first one. The SF2 values are measured in driver 11.00.

| Field: unit, moment | GT | SW | CC | SF2 |
| --- | --- | --- | --- | --- |
| `callsPerFrame`: calls in a video frame | 1-16, not in the file | 1-8 | 1-15 | 1 |
| `advance`: parts that run once a frame, not every call (`Instrument.advance` overrides) | none | all but wave; an instrument can add pulse, or pulse and filter | row | all |
| `rules.commandCall`: call of a row in which its commands act | 0 (slides from 1) | 2 | 2 (portamento 0) | 1 |
| `rules.instrumentWithoutNote`: at once, or at the next note | vibrato | tables: the running positions are read in the new instrument | next-note | next-note |
| `Subtune.tempo`, `tempo` command: calls for each row, a cycle repeats | tempo, funk pair | tempo, program | speed + 1 | value + 1, chain |
| `OrderEntry.transpose`: semitones, from this entry on | -16 to 14 | -16 to 15 | about -32 to 31 | -32 to 31 |
| `Channel.loop`: where the list continues; `subtune`: in another one | entry | entry, subtune | entry | entry |
| `Channel.end`: what the end of a list without loop stops | song | voice | - (every list goes on) | song (from 11.04.1) |
| `Note.on.restart`: false keeps envelope and tables of the sounding note, from call 0 | portamento row | legato | tie | tie |
| `gateLead`: calls before the next note; `rules.gateLeadFrom` says whose value | 0-63, of the sounding instrument | 0-2, of the instrument of the next note | 2 | 2 |
| `restart`: written in those calls, taken from the instrument of the next note | gate off, player's ADSR, each by flag | HR ADSR | gate off; ADSR by flag | gate off always; restart table ADSR by flag |
| `start`: control and gate written in call 0 of a note | first waveform or gate switch | first waveform, when the instrument switches it on | waveform, unless soft restart | $01, or $09; frequency from call 1 |
| `envelope`: ADSR, call 0 | yes | yes | yes | yes |
| `vibrato.delay`: calls of effects before the instrument vibrato starts; null never | delay byte - 1 | delay byte + 1; 0 for the increasing type and from 128 | - | - |
| `tables`: table and position an instrument starts at call 0 or 1 | wave, pulse, filter | own wave, pulse, filter; chord | wave, pulse, filter | wave, pulse, filter, restart |
| `TableRef.reset`: returns at every note, or when a row names the instrument | note | per instrument (pulse, filter) | note (not at a tied note) | note; 11.05 flag for pulse |
| `gateOff`: position each table jumps to when the gate goes off (a wave position: instead of the gate bit) | - | wave, pulse, filter | - | - |
| `transpose`: semitones added to each note | - | octave shift | - | - |
| `waveSpeed`: calls for each wave step (`hold` + 1 instead for a step that has `hold`) | 1 | speed byte + 1 | speed + 1 | 1 |

Commands act from `rules.commandCall` of their row. `lasts` of `slide`, `portamento` and `vibrato` says when the effect ends: with the `row`, at the next `note`, or when `changed`.

| Command: unit | GT | SW | CC | SF2 |
| --- | --- | --- | --- | --- |
| `slide`: rate in each call | register or semitone; row | exponential; note | register; note | register; note of a new pitch |
| `portamento`: rate towards the note, or immediate | row | exponential; note | register; changed | register; changed |
| `vibrato.shape`: depth in each call, calls each way, first calls | compare + 2; half, rounded up; up | exponential | nibbles + 1; half; `growth` | XX + 1; half; semitone / 2^YY, up |
| `envelope`, `waveform`: register nibbles or byte | yes | yes | envelope | envelope; `lasts` note or changed |
| `table`: start, stop or (`relative`) move in a table | wave, pulse, filter | also chord, tempo; relative | pulse, filter, chord | wave, pulse, filter, tempo |
| `filter`: cutoff in 1/16 of $D416, resonance, route, mode | cutoff; resonance and route | yes | through the table | through the table |
| `volume`: 0-15 | yes | yes | yes | from 11.02 |
| `delay`: calls before the note | - | yes | - | from 11.04 |
| `detune`: register units added while the voice sounds | - | yes | until the next note | - |
| `chord`: chord table position, calls for each note | - | yes | yes | arpeggio, speed + 1 (the first note one call less) |
| `pulse`: 12-bit width | - | high nibble | - | - |
| `offset`: 16-bit frequency written | - | - | - (its command 3 is `detune`) | - |
| `stop`: ends the running slide, vibrato or portamento | - | - | command 8 | - |

A table entry acts in the call in which the player reaches it. Several instruments can start at different positions of one table. A `raw` entry keeps two bytes that the typed `meaning` would write differently, and a `raw` command says what it does.

| Entry field: unit, moment | GT | SW | CC | SF2 |
| --- | --- | --- | --- | --- |
| wave `wait`: calls before the step acts | 0-15 | 0 | 0 | 0 |
| wave `hold`: further calls after it acted | 0 | repeat row (no waveform): 0-15 | delay | 0 |
| wave `control`, `pitch` (`chord`: the chord's note), `detune` | control, pitch | control, pitch, chord, detune | control, pitch, chord | control, pitch |
| pulse, filter `set`: written in the first call | own step | own step | with the sweep | own step |
| `add`, `calls`: change in each call, number of calls (0: stays) | from the first call | from the first call | pulse from the first; filter from the second (`delay` 1) | from the first |
| `idle`: calls without change after the sweep (with it, `calls` 0 is a step that changes nothing) | 0 | 1 | 0 | 0 |
| `track`: keyboard tracking value | - | yes | - | - |
| `next`: position that follows, null stops | jump entry | jump entry | in each step | jump entry |
| filter `mode`, `resonance`, `route` (`voice`: the instrument's) | with the next cutoff | own voice; a row can name the routed voices | a step of one call, with or without a cutoff | with the cutoff |
| `chord`: semitones; `tempo`: calls; `restart`: ADSR; `command` | command in wave table | chord, tempo | chord, command | chord, tempo, restart, command |

## SID Factory II

`project/sf2.ts` reads the values from the machine code of the drivers 11.00 to 11.05. A project of another driver is not read. A pulse or filter step of counter n acts n times up to 11.02 (a filter step n + 1 times), and n + 1 times from 11.03; `calls` holds the number of calls, so the writer encodes the counter for its driver. `Instrument.routeFilter` is the filter enable flag of 11.03. The `delay` of a command table entry is the note delay of 11.04, and a row holds it as a `delay` command beside the other one. A `jump` with `fromStart` counts from the position where the chord or tempo table was started. The fret slide is a `raw` command. The driver, the auxiliary data, the volume and the filter mode at the start and the song names are `extras`; `--driver` replaces the driver. A SID Factory II song has no title, author or copyright.

## CheeseCutter

CheeseCutter counts `gateLead` and the tempo in calls of its sequencer, which runs once a frame. A wave entry with `hold` lasts so many calls more than one, in place of the speed of the instrument; the file stores it on the following row. A pulse or filter step that stops goes to row 0, and is read as `next` null when that row waits for ever. A row that takes its command from the command table names it in `Command.entry`; `Instrument.pulseWidth` is a width the instrument sets itself, and `restart.releaseOnly` a hard restart that writes sustain and release alone. The player of the song is an `extras` entry without the song data; `--driver` replaces it.

## SID-Wizard

`project/sidwizard.ts` reads the values from the normal player (fine filter sweep, keyboard tracking); a module can name a player variant without some of these. Row commands keep their column in `Row.columns`. An exponential rate is the value of the big effect; the player adds the note to half of it, rounded up. The vibrato commands of a row take the start of their triangle from the vibrato type of the sounding instrument. Bytes that mean the same as the ones written from the model, and bytes the player does not read, are `sid-wizard-spelling` extras; the writer uses one only while it still decodes to its element, and the classification ignores them. Editor and player settings of the header are a `sid-wizard-header` extra. At a multispeed rate the player runs the extra calls of a voice without an instrument on data that is no instrument, so a byte that no instrument uses can be heard there; the spellings keep such bytes. A loop into the middle of the commands before a pattern is read as a loop to the entry. Without the spellings a module can differ where the model has no value for what the player reads: the upper four bits of a pulse width set in a table (the SID ignores them), an instrument chord number beyond the chord table, and the vibrato type of an instrument whose own vibrato does not turn.

## Translation

`project/translate/` turns a project of one format into a project in the terms of another. `translateProject(project, capabilities)` knows the project and `TARGET_CAPABILITIES`; it does not depend on a pair of formats. The result names its source format in `source.translatedFrom`, holds no `origin` bytes and no extras, and is what the writer of the target takes. GoatTracker, SID-Wizard and CheeseCutter convert to each other this way.

The steps are clocks (`clocks.ts`), instruments and tables (`instruments.ts`, `tables.ts`), commands (`commands.ts`), order lists and patterns (`order.ts`) and texts (`texts.ts`). Each element that does not keep its meaning is classified. What the target lacks is left out, classified UNSUPPORTED, and the conversion goes on; `--lossless` then fails. A song that exceeds a size limit of the target (an order list, a table, the number of different instruments) is converted through the score, with a notice.

### Differences between players

Where players differ, the capabilities say how and the steps act on that. A target without a form for a value takes the nearest one, or a longer form that plays closer:

- A wave step of a CheeseCutter player names a pitch, and its delay is stored in the step after it (`wave.holdPitch`, `wave.delayOnNext`). A step of several calls is followed by a step without a waveform that carries the delay.
- A CheeseCutter wave step cannot go below the note (`wave.negativePitch`). The program is written higher and the notes of its instrument lower by as much.
- Its pulse and filter steps each name the next one, and row 0 is where a stopped table waits (`sweep.nextInStep`). The first call of a filter sweep does not add (`sweep.filterDelay`): the step writes the value of the first addition. A row command reaches the first 32 rows, so the programs that commands start are placed there.
- It has no filter cutoff command: the command becomes a filter table step. A chord command of a source adds notes to the running wave program (`wave.chordAdds`); for a target without that, the wave program with the chord is written out.
- An effect of CheeseCutter lasts until the next note and a portamento until command 8 (`lasts`, `portamentoLasts`, `stop`). A vibrato command starts its swing again, so a repeated one is left out while it runs.
- It has no instrument vibrato (`vibrato.instrument`): a vibrato command on the row in which the vibrato starts plays it.
- It has one attack and decay value for all hard restarts, in row 0 of the command table (`restart.sharedAttackDecay`): the most frequent one is taken.
- It has no tempo of one voice and one alternating tempo, in the chord table (`voiceTempo`, `tempoTable`).

A writer of another target whose player has one of these forms (register slide rates, chords, a command table: SID Factory II) sets the same fields.

Limits of CheeseCutter as a target:

- A released or restored gate of a row acts two calls after the row, and GoatTracker acts its gate lead before the row, so a note ends a few calls late (or early, in the other direction).
- A pulse width is stored in steps of 16.
- SID-Wizard routes a voice to the filter in the call of the note and sets mode, resonance and cutoff from the call after it. A CheeseCutter step sets mode,
  resonance and voices together, so the routing comes one call late.
- A command acts in the third call of its row, and a row holds one command. The second command of a SID-Wizard row is left out.
- An instrument does not route its voice to the filter and has no tables of its own: the 63 free rows of the pulse and of the filter table hold the programs of all instruments. A song that does not fit, or has more than 48 different instruments, is converted through the score.
- A vibrato of an instrument starts on a row, not between two rows, and a note that goes on into another pattern does not start it there.
- Speed commands that all set the speed the song has from its first row on are left out: a command for rows of 3 calls can skip the call that moves to the next pattern.
- A SID-Wizard song with two SIDs needs a stereo driver.

Limits of CheeseCutter as a source:

- CheeseCutter acts a command two calls after the start of the row, GoatTracker at its start.
- CheeseCutter runs the filter program of an instrument in the call that starts the note, GoatTracker and SID-Wizard from the call after it.
- A CheeseCutter envelope command sets both envelope registers, and a GoatTracker or SID-Wizard row holds one command: the register that differs from the instrument is written.
- A portamento that runs over notes that start the instrument is a glide only on the notes that keep it.
- A SID-Wizard instrument holds 37 table rows and a SID-Wizard song 36 instruments and 127 order list bytes; larger songs are converted through the score.

Limits of GoatTracker and SID-Wizard that stay:

- A released or restored gate of a row acts the gate lead before the row in GoatTracker and at the row in SID-Wizard.
- SID-Wizard routes a voice to the filter, and writes the volume, one call before GoatTracker does at the same place.
- A GoatTracker pulse sweep skips the call that reads a row; a SID-Wizard sweep takes one call more for each step. Slides and vibratos of GoatTracker also skip that call.
- The two players hold different slide rates and vibrato depths; a vibrato shallower than the smallest of SID-Wizard is left out.
- A `.sng` file does not store how many times a frame the song is played.
- SID-Wizard has no copyright text, and some commands of each player have no equal in the other.

**No example song of the three editors passes `musical` yet in a conversion to or from CheeseCutter**, on the score path or on the project path. The results on
the test corpus, where one case holds one feature, do not carry over to whole songs.

## Classification

A writer returns one classification for each source element, with the classes of `conversion-guarantees.md` and a sentence that names the musical effect. It does not assert them: it reads the written file with the reader of the target and compares each element with the source element, after moving table positions and split patterns to where it put them. A writer may therefore write the nearest form of the target, and the difference is reported. It refuses what has no near form, such as a command the target does not have. Losses for the reports are derived from the classification. The verifier does not use it: it reads both files with its own readers.

## Targets and helpers

`project/capabilities.ts` holds the limits, table kinds, commands, clocks and vibrato and slide forms of the four targets, with the source of each group. `tables.ts` places the tables of one kind into one table and moves every position, `patterns.ts` splits long patterns and their order lists, and `rates.ts` converts between register and semitone rates and gives the error at each pitch the song uses.

## Introduction

A pair of formats changes to the project path when, over the corpus, it passes at least every case that the score path passes. Until then the score path stays the default for this pair. `scripts/interchange-paths.mjs` measures both paths of a pair: the `musical` status of each case and the share of item-calls that agree.
