# 0002. Vibrato, slides and glides can stand still in the first call of each row

Date: 2027-01-01

Status: Proposed

Decision record: [ADR-0020](../adr/0020-pitch-rests-on-the-row.md)

## Need

Many trackers move the pitch only between the rows: a slide at 6 calls a row makes 5 steps. SIDSource moves it in every call. An importer has to take the mean speed today, so the pitch is right at the end of each row and wrong inside it.

## Songs

Who leaves out a call, and when. "Source" means read in the source code or in a published model of the player. "Traces" are registers of HVSC tunes, 50 s each, with the share of the tunes that had enough movement to judge.

| Player | What rests | When | Evidence |
| --- | --- | --- | --- |
| ProTracker, FastTracker 2, Impulse Tracker, Scream Tracker 3 modules | pitch and volume slides | first tick of each row | source: Furnace sets "Don't slide on the first tick of a row" in its readers of these four formats; SIDSource's own MOD importer counts speed - 1 steps |
| GoatTracker 2 | slides, glides, vibrato; pulse tables in another call | first call of each row; pulse: the call that reads the next row, mostly 2 calls before | source (default options); traces 65 of 107 |
| GoatTracker 1 | the same | the same | traces 91 of 114; in both together 94 of 98 that can be judged rest in every row |
| DMC | pitch and pulse | the call in which the voice reads its next event, not every row | source model; traces 43 of 117; in a second run 16 tunes rest in every row and 16 only in some |
| Music Assembler | pitch and pulse | as DMC | source model; traces 12 of 114 |
| Future Composer | pitch and pulse | as DMC | source model only; most tunes do not run in the emulator |
| JCH NewPlayer | pulse, pitch | mostly around the start of a note | traces 24 of 115 on the row grid, mostly version 20 |
| John Player | pulse, pitch | partly on the row grid | traces 26 of 116 |
| SID-Wizard | nothing, except at a note without hard restart | | source; traces 4 of 105, which is the error of the method |
| SID Factory II, CheeseCutter | nothing on the row grid; CheeseCutter's tables pause around a restart | | [measured](../../sidsource/doc/design/meaning.md), traces 2 of 89 |
| Furnace, DefleMask songs | nothing | | source |
| 29 more players | nothing on the row grid in most tunes; 4 players have it in 10 to 13 % of their tunes; SIDDuzz'It and Laxity NewPlayer 21 pause at the start of a note | | traces 38 of 1,208 (18 to 50 tunes each), about the error of the method |
| Master Composer, SongSmith, MusicShop | not known: the tunes do not run in the emulator | | |
| Soundmonitor | nothing | | source model only |

The statement "only GoatTracker needs it" is wrong. The rule "the pitch rests in the first call of each row" belongs to the whole family of module trackers and to GoatTracker 1 and 2 (9,436 files of HVSC). The **pulse table** rests in another call; traces show this in several players ([0011](0011-pause-of-a-pulse-table.md)). DMC and its relatives have a third rule.

## What was tried

An exact model of the GoatTracker player on 288 songs; "pass" is 99.5 % by sound and by registers. The tables go on in the restart ([0001](0001-tables-until-the-next-attack.md)) except in the last three rows.

| Movement in the text | pass | no clear difference in 99.5 % of the time |
| --- | --- | --- |
| mean speed for pitch and pulse (today) | 50 | 124 |
| mean speed for the pitch, pulse sweeps written with their rests | 65 | 136 |
| **pitch rests in the first call of the row, pulse sweeps written with their rests** | **117** | **262** |
| pitch and pulse rest in the first call of the row | 81 | 225 |
| pitch in the first call, pulse in a call of its own | 117 | 274 |
| mean speed, tables stand in the restart (today's language and importer) | 6 | 42 |
| pitch rests, pulse sweeps written, tables stand | 16 | 66 |
| pitch in the first call, pulse in a call of its own, tables stand | 16 | 68 |

- **Pulse tables** have their own field in 0011. With it and this one 335 of 336 songs pass in the model.
- **The pitch has no such way.** `vibrato`, `slide` and `portamento` have no steps. Wavetable steps with `add` can spell a slide or a vibrato for one length of row, also on a held note with `set.wavetable` and `note: hold`. They take the wavetable from the instrument, and a slide that starts at another place of the row needs another table.
- **Exporter and player** cannot help: the text has to say it.

## Scenarios

The prototype ([pull request 146](https://github.com/chrisgleissner/sidsource/pull/146)) has the first rule under the name `pitch_moves: between_rows`. All values come from the model of [spec 0003](0003-sidsource-1.9.md#meaning).

```gherkin
Scenario: a slide rests on the row, and the pulse does not
  Given rows of 8 calls, tempo.row_pause { pitch: 0 } and an instrument with slide { add: 10 }
  When a note is held for three rows
  Then the distance from the note is 70 in calls 7 and 8, and 140 in calls 15 and 16
  And a pulse table with add 16 and without row_pause moves in every call

Scenario: the delay of a vibrato counts the calls that move
  Given rows of 4 calls, row_pause { pitch: 0 } and a vibrato with depth_reg 40, rate 3 and delay 4
  When a note is held
  Then the distance from the note in calls 0 to 15 is 0, 0, 0, 0, 0, 0, 10, 20, 20, 30, 40, 30, 30, 20, 10, 0

Scenario: the duration of a glide counts the calls that move
  # worked out by hand, and the prototype gives the same values
  Given rows of 4 calls and row_pause { pitch: 0 }
  When C3 is followed by E3 with portamento 6, 579 register units higher
  Then the distance from C3 in calls 0 to 7 of the E3 is 0, 97, 193, 290, 290, 386, 483, 579

Scenario: a track with a grid of its own
  # the prototype does not do this yet
  Given a song with rows of 8 calls and a track with rows of 5 calls and row_pause { pitch: 0 }
  When the track holds a note with slide { add: 10 }
  Then the distance from the note is 40 in calls 4 and 5, and 80 in calls 9 and 10

Scenario: a pause in another call
  Given rows of 5 calls, row_pause { pitch: 1 } and slide { add: 10 }
  Then the distance from the note is 30 in calls 3 and 4, and 70 in calls 8 and 9

Scenario: a bend in beats
  Given row_pause { pitch: 0 } and a note with bend { to: C4 }
  Then the score is refused with "bend counts beats; with tempo.row_pause write slide or portamento: { add }"

Scenario: an existing score
  Given the score without row_pause
  Then the compiled bytes are those of today

Scenario: rows that are too short
  Given rows of 1 frame at speed 1 and row_pause { pitch: 0 }
  Then the score is refused with "tempo.row_pause.pitch: 0 needs a row of at least 2 player calls"
```

## Text

```yaml
tempo: { frames: [6], row: 0.25, row_pause: { pitch: 0 } }   # vibrato, slides and glides stand still in the first call of each row
```

Without it a slide of 50 units a call has to be written as `slide: { add: 42 }` and misses the original by up to 42 units inside each row.

## Meaning

Rows, clocks and the order of a call are those of [spec 0003](0003-sidsource-1.9.md#times-rows-and-lengths). `row_pause` has one meaning in the whole language: **in one call of each row the movement stands still, `n` player calls before the next row; 0 is the first call of the row.**

| Subject | What happens with `row_pause: { pitch: n }` |
| --- | --- |
| What rests | `vibrato`, `slide`, `portamento`, `glide` and `slide_from`. The distance from the note that the movement has reached stands still. A note that begins in this call takes its start pitch, and a wavetable step acts as usual. |
| What goes on | Wavetables with all their steps, also `add` and `reg`; pulse tables, `pwm_sweep`, the filter, and the volume. |
| `bend` | Refused, because its length is in beats. |
| Which grid | That of the voice at this moment: song, section or track. The value is not taken over from another grid. |
| An entry that `late` or `feel` moves | The rows do not move with it. |

**Why the pitch has its number in the tempo, and a pulse table in the table.** The word and its rule are the same. The place differs, because the pitch moves in five fields of instruments, patterns and notes, and all movements of a song rest together. A pulse table is one place, and in 26 of 288 songs the tables of one song rest in different calls: one number for the song gives 307 of 336, a number for each table 335.

## Default

Absent: the pitch moves in every call, as today. The 107 committed score files keep their bytes.

## Validation

A mapping with `pitch`, a whole number 0 to 254. It needs a frame grid, and at least one row has to be long enough for the pause. `pitch` is the only name: `row_pause of a pulse table stands in the table`.

## Cost

Measured on one score with three voices: 76 bytes, 68 cycles a call in the mean and 105 in the longest call. Lines: none.

## Decision

One number in the frame grid, for the pitch, with the word that pulse tables have.

- **No change:** 65 instead of 117 of 288 songs in the model, before the pauses of 0011.
- **A word of its own (`pitch_moves: between_rows`, the first draft):** the same idea would have two names, one a word and one a number.
- **One number for pitch and pulse:** 81 of 288 songs, because pulse tables rest in other calls.
- **A field of each vibrato and slide:** the same fact in many places, and no song needs a mixture.

Left out, as a named difference of the conversion: the rule of DMC, Music Assembler and Future Composer, whose tunes rest in the call that reads an event.
