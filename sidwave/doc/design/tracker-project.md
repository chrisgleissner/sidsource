# Tracker project model

A conversion from one tracker format to another passes a `TrackerProject` from the reader of the source to the writer of the target. The SIDWave score is still produced for `--keep-score`, for the metrics and for every other format, but a tracker writer no longer has to rebuild patterns, instruments and commands from it.

```
source file -> parser -> TrackerProject -> planner (classification) -> target writer
                      -> SIDWave score   -> all other formats
```

The existing importers and exporters stay. A pair of formats uses the project path when both sides provide it: `readProject` and `writeProject` of `FormatDefinition`. A score as source uses the score path, as before. GoatTracker to GoatTracker is the one pair on the project path (`project/goattracker.ts`). A voice limit below the number of channels of the source uses the score path.

## Rules

1. **Nothing is rounded by a reader.** Values stay in the unit of the source: register deltas, player calls, table positions, raw control bytes. The writer decides how to express them.
2. **Nothing is dropped silently.** What the model has no field for goes to `extras` with the element it belongs to, and the planner classifies it.
3. **Identity and sharing are kept.** Patterns, instruments and tables have an id, and everything refers to ids. Unused ones are included.
4. **All subtunes are included.**
5. **Times are player calls**, counted from the start of the row or note, and never seconds or beats. The number of calls per frame is a property of the project.
6. The model does not refer to a target format and holds no choice made for one.

## Model

`TrackerProject`
: `source` (format, version, driver), `texts` (title, author, copyright and others, with the raw bytes), `clock` and `sidModels` when the file stores them, `sids`, `callsPerFrame`, `subtunes`, `patterns`, `instruments`, `tables`, `extras`.

`Subtune`
: start tempo and one `Channel` for each voice. A channel has its order list, its own loop position or an end, and the commands after the last entry. An order entry has the pattern id, the transposition in semitones that it sets (absent: the transposition stays), the number of times the pattern plays and commands. The loop position says whether all of the entry, its repeat count or only its pattern runs again, because a transposition that is not read again stays as the end of the list left it.

`Pattern`
: id, name and rows. A row has `note` (`on` with a pitch in semitones, `tie`, `off`, `gate-on`, `rest`), the instrument id when the row names one, and a list of commands in the order in which the player executes them.

`Command`
: a tagged union. Each kind states its unit. A `slide`, `portamento`, `vibrato` or `tempo` command can name the position of the speed table through which the source shares its value (`ref`). The value in the command is authoritative; a writer keeps `ref` only while the entry holds that value.

| Kind | Values |
| --- | --- |
| `slide` | direction; register units for each call, or a fraction of the semitone distance at the current note |
| `portamento` | as `slide`, towards the note; or immediate (legato) |
| `vibrato` | register units for each call, or a fraction of the semitone distance; calls until the direction changes; delay |
| `envelope` | attack and decay, sustain and release, each optional |
| `waveform` | raw control byte |
| `table` | kind of table, table id and position |
| `filter` | cutoff, resonance, routing or mode as register values |
| `volume` | 0 to 15 |
| `tempo` | calls for each row, one value or a cycle; for one voice or for all |
| `delay` | calls before the note |

`Instrument`
: id, name, envelope, `start` (what the player writes on the first call of a note: control byte, and whether the gate is on), `restart` (number of calls before the next note, whether the gate goes off, and the envelope and control byte written in these calls; the envelope can be the player's setting, which the file does not store), vibrato with delay, and for each kind of table the id and start position.

`Table`
: kind, id and entries in the source order. An entry is a step or a jump to a position. Steps hold raw control bytes, relative or absolute pitch, register values, register deltas and the number of calls. Several instruments can start at different positions of one table. An entry or a command that the typed kinds would write differently is kept as raw bytes, so that the model can be written without the bytes of the source.

Each element has an `origin`: its id in the file and its native bytes. A writer of the same format uses these bytes for an unchanged element, which preserves encodings that mean the same as another one (a repeated transposition, the unused bytes of an end row). A writer of another format must not read them.

## Classification

A writer returns one classification for each source element, with the classes of `conversion-guarantees.md` (`EXACT`, `EQUIVALENT`, `EXPANDED`, `APPROXIMATE`, `UNSUPPORTED`, `UNKNOWN`) and a sentence that names the musical effect. The capabilities of the target format and driver version are data, not code spread over the writer. The classification depends on the song: a feature that the song does not use is not listed. Losses for the existing reports are derived from the classification, so that both cannot disagree.

The verifier does not use this classification as evidence. It reads both files with its own readers.

## Introduction

A pair of formats changes to the project path when, over the corpus, it passes at least every case that the score path passes. Until then the score path stays the default for this pair.
