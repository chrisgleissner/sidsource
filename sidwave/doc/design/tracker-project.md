# Tracker project model

A conversion from one tracker format to another passes a `TrackerProject` from the reader of the source to the writer of the target. The SIDWave score is still produced for `--keep-score`, for the metrics and for every other format, but a tracker writer no longer has to rebuild patterns, instruments and commands from it.

```
source file -> parser -> TrackerProject -> planner (classification) -> target writer
                      -> SIDWave score   -> all other formats
```

The existing importers and exporters stay. A format on the project path provides `readProject` and `writeProject` of `FormatDefinition`, and a conversion within the format uses them: GoatTracker to GoatTracker (`project/goattracker.ts`) and CheeseCutter to CheeseCutter (`project/cheesecutter.ts`). A score as source uses the score path, as before. A voice limit below the number of channels of the source uses the score path.

## Rules

1. **Nothing is rounded by a reader.** Values stay in the unit of the source: register deltas, player calls, table positions, raw control bytes. The writer decides how to express them.
2. **Nothing is dropped silently.** What the model has no field for goes to `extras` with the element it belongs to, and the planner classifies it.
3. **Identity and sharing are kept.** Patterns, instruments and tables have an id, and everything refers to ids. Unused ones are included.
4. **All subtunes are included.**
5. **Times are numbers of player calls**, counted from the start of the row or note, never seconds, beats or compare values of a player.
6. The model does not refer to a target format and holds no choice made for one.

## Model

A `TrackerProject` holds `source`, `texts` (with the raw bytes), `clock` and `sidModels` when the file stores them, `sids`, `callsPerFrame`, `advance`, `rules`, `subtunes`, `patterns`, `instruments`, `tables` and `extras` (each with its element and, where it has one, subtune and channel). Patterns, instruments and tables have ids, and everything refers to ids. A writer of the same format uses the bytes in `origin` for an unchanged element; a writer of another format must not read them.

Values are given for GoatTracker 2.77 (GT), SID-Wizard 1.97 (SW), CheeseCutter 2.10 (CC) and SID Factory II driver 11 (SF2). `-`: the player has no such thing. `?`: not yet read from the player. A call is one call of the play routine, and call 0 of a row or a note is the first one. The SF2 values are measured in driver 11.00.

| Field: unit, moment | GT | SW | CC | SF2 |
| --- | --- | --- | --- | --- |
| `callsPerFrame`: calls in a video frame | 1-16, not in the file | 1-8 | 1-15 | 1 |
| `advance`: parts that run once a frame, not every call (`Instrument.advance` overrides) | none | all but wave; an instrument can add pulse and filter | row | all |
| `rules.commandCall`: call of a row in which its commands act | 0 (slides from 1) | 2 | 2 (portamento 0) | 1 |
| `rules.instrumentWithoutNote`: at once, or at the next note | vibrato | tables | next-note | next-note |
| `Subtune.tempo`, `tempo` command: calls for each row, a cycle repeats | tempo, funk pair | tempo, program | speed + 1 | value + 1, chain |
| `OrderEntry.transpose`: semitones, from this entry on | -16 to 14 | -16 to 15 | about -32 to 31 | -32 to 31 |
| `Channel.loop`: where the list continues; `subtune`: in another one | entry | entry, subtune | entry | entry |
| `Channel.end`: what the end of a list without loop stops | song | voice | - (every list goes on) | ? |
| `Note.on.restart`: false keeps envelope and tables of the sounding note, from call 0 | portamento row | legato | tie | tie |
| `gateLead`: calls before the next note, while this instrument sounds | 0-63 | per instrument | 2 | 2 |
| `restart`: written in those calls, taken from the instrument of the next note | gate off, player's ADSR, each by flag | HR ADSR | gate off; ADSR by flag | gate off always; restart table ADSR by flag |
| `start`: control and gate written in call 0 of a note | first waveform or gate switch | first waveform | waveform, unless soft restart | $01, or $09; frequency from call 1 |
| `envelope`: ADSR, call 0 | yes | yes | yes | yes |
| `vibrato.delay`: calls of effects before the instrument vibrato starts; null never | delay byte - 1 | delay byte | - | - |
| `tables`: table and position an instrument starts at call 0 or 1 | wave, pulse, filter | own wave, pulse, filter; chord | wave, pulse, filter | wave, pulse, filter, restart |
| `TableRef.reset`: returns at every note, or when a row names the instrument | note | per instrument (pulse, filter) | note (not at a tied note) | note; 11.05 flag for pulse |
| `gateOff`: position each table jumps to when the gate goes off | - | wave, pulse, filter | - | - |
| `transpose`: semitones added to each note | - | octave shift | - | - |
| `waveSpeed`: calls for each wave step | 1 | speed byte + 1 | speed + 1 | 1 |

Commands act from `rules.commandCall` of their row. `lasts` of `slide`, `portamento` and `vibrato` says when the effect ends: with the `row`, at the next `note`, or when `changed`.

| Command: unit | GT | SW | CC | SF2 |
| --- | --- | --- | --- | --- |
| `slide`: rate in each call | register or semitone; row | exponential; ? | register; note | register; note of a new pitch |
| `portamento`: rate towards the note, or immediate | row | exponential; ? | register; changed | register; changed |
| `vibrato.shape`: depth in each call, calls each way, first calls | compare + 2; half, rounded up; up | exponential | nibbles + 1; half; `growth` | XX + 1; half; semitone / 2^YY, up |
| `envelope`, `waveform`: register nibbles or byte | yes | yes | envelope | envelope |
| `table`: start, stop or (`relative`) move in a table | wave, pulse, filter | also chord, tempo; relative | pulse, filter, chord | wave, pulse, filter, tempo |
| `filter`: cutoff in 1/16 of $D416, resonance, route, mode | cutoff; resonance and route | yes | through the table | through the table |
| `volume`: 0-15 | yes | yes | yes | from 11.02 |
| `delay`: calls before the note | - | yes | - | from 11.04 |
| `detune`: register units added while the voice sounds | - | yes | until the next note | - |
| `chord`: chord table position, calls for each note | - | yes | yes | arpeggio, speed + 1 (the first note one call less) |
| `pulse`: 12-bit width | - | high nibble | - | - |
| `offset`: 16-bit frequency written | - | ? | - (its command 3 is `detune`) | - |

A table entry acts in the call in which the player reaches it. Several instruments can start at different positions of one table. A `raw` entry keeps two bytes that the typed `meaning` would write differently, and a `raw` command says what it does.

| Entry field: unit, moment | GT | SW | CC | SF2 |
| --- | --- | --- | --- | --- |
| wave `wait`: calls before the step acts | 0-15 | ? | 0 | 0 |
| wave `hold`: further calls after it acted | 0 | ? | delay | 0 |
| wave `control`, `pitch` (`chord`: the chord's note), `detune` | control, pitch | control, pitch, chord, detune | control, pitch, chord | control, pitch |
| pulse, filter `set`: written in the first call | own step | own step | with the sweep | own step |
| `add`, `calls`: change in each call, number of calls (0: stays) | from the first call | from the first call | pulse from the first; filter from the second (`delay` 1) | from the first |
| `idle`: calls without change after the sweep | 0 | 1 | 0 | 0 |
| `track`: keyboard tracking value | - | yes | - | - |
| `next`: position that follows, null stops | jump entry | jump entry | in each step | jump entry |
| filter `mode`, `resonance`, `route` (`voice`: the instrument's) | with the next cutoff | own voice | a step of one call, with or without a cutoff | with the cutoff |
| `chord`: semitones; `tempo`: calls; `restart`: ADSR; `command` | command in wave table | chord, tempo | chord, command | chord, tempo, restart, command |

CheeseCutter counts `gateLead` and the tempo in calls of its sequencer, which runs once a frame. A wave entry with `hold` lasts so many calls more than one, in place of the speed of the instrument; the file stores it on the following row. A pulse or filter step that stops goes to row 0, and is read as `next` null when that row waits for ever. A row that takes its command from the command table names it in `Command.entry`; `Instrument.pulseWidth` is a width the instrument sets itself, and `restart.releaseOnly` a hard restart that writes sustain and release alone. The player of the song is an `extras` entry without the song data; `--driver` replaces it.

## Classification

A writer returns one classification for each source element, with the classes of `conversion-guarantees.md` and a sentence that names the musical effect. It does not assert them: it reads the written file with the reader of the target and compares each element with the source element, after moving table positions and split patterns to where it put them. A writer may therefore write the nearest form of the target, and the difference is reported. It refuses what has no near form, such as a command the target does not have. Losses for the reports are derived from the classification. The verifier does not use it: it reads both files with its own readers.

## Targets and helpers

`project/capabilities.ts` holds the limits, table kinds, commands, clocks and vibrato and slide forms of the four targets, with the source of each group. `tables.ts` places the tables of one kind into one table and moves every position, `patterns.ts` splits long patterns and their order lists, and `rates.ts` converts between register and semitone rates and gives the error at each pitch the song uses.

## Introduction

A pair of formats changes to the project path when, over the corpus, it passes at least every case that the score path passes. Until then the score path stays the default for this pair.
