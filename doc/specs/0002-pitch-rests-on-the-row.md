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

The statement "only GoatTracker needs it" is wrong. The rule "the pitch rests in the first call of each row" belongs to the whole family of module trackers and to GoatTracker 1 and 2 (9,436 files of HVSC). The rest of the **pulse table** in another call is GoatTracker's own. DMC and its relatives have a third rule.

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

- **Pulse sweeps with existing steps** (`{ add: 16, frames: 5 }, { add: 0 }`) reach the same number of songs as a second field. They cost 4 times as many steps (median 154 instead of 36) and 13 lines in the median song. Three of 62 texts pass the limit of 255 steps and are refused.
- **The pitch has no such way.** `vibrato`, `slide` and `portamento` have no steps. Wavetable steps with `add` could spell a vibrato for one pitch and one row length, but not a glide or a slide that starts on a held note.
- **Exporter and player** cannot help: the text has to say it.

## Scenarios

The tests are in `sidsource/test/meaning/prototypeMovement.test.mjs` of the prototype ([pull request 146](https://github.com/chrisgleissner/sidsource/pull/146)), which is not merged.

```gherkin
Scenario: a slide rests on the row, and the pulse does not
  # test "pitch_moves: between_rows leaves a slide and a table step of the pulse apart: only the pitch rests in the first call of a row"
  Given rows of 8 calls, tempo.pitch_moves: between_rows and an instrument with slide { add: 10 }
  When a note is held for three rows
  Then the distance from the note is 70 in calls 7 and 8, and 140 in calls 15 and 16
  And a pulse table with add 16 moves in every call

Scenario: the delay of a vibrato counts the calls that move
  # test to be written; worked out by hand, and the prototype gives the same values
  Given rows of 4 calls, pitch_moves: between_rows and a vibrato with depth_reg 40, rate 3 and delay 4
  When a note is held
  Then the distance from the note in calls 0 to 15 is 0, 0, 0, 0, 0, 0, 10, 20, 20, 30, 40, 30, 30, 20, 10, 0

Scenario: the duration of a glide counts the calls that move
  # test to be written; worked out by hand, and the prototype gives the same values
  Given rows of 4 calls and pitch_moves: between_rows
  When C3 is followed by E3 with portamento 6, 579 register units higher
  Then the distance from C3 in calls 0 to 7 of the E3 is 0, 97, 193, 290, 290, 386, 483, 579

Scenario: a track with a grid of its own
  # test to be written; the prototype does not do this yet
  Given a song with rows of 8 calls and a track with rows of 5 calls and pitch_moves: between_rows
  When the track holds a note with slide { add: 10 }
  Then the distance from the note is 40 in calls 4 and 5, and 80 in calls 9 and 10

Scenario: an existing score
  # test "without pitch_moves, and with every_call, a score keeps its bytes"
  Given the score without pitch_moves
  Then the compiled bytes are those of today

Scenario: a row that is too short
  # test "wrong values are refused with their place"
  Given rows of 1 frame and pitch_moves: between_rows
  Then the score is refused with "tempo.pitch_moves: between_rows needs rows of at least 2 frames"
```

## Text

```yaml
tempo: { frames: [6], row: 0.25, pitch_moves: between_rows }   # vibrato, slides and glides stand still in the first call of each row
```

Without it a slide of 50 units a call has to be written as `slide: { add: 42 }` and misses the original by up to 42 units inside each row.

## Meaning

| Subject | What happens with `between_rows` |
| --- | --- |
| What rests | `vibrato`, `slide`, `portamento`, `glide`, `slide_from` and `bend`. The distance from the note that the movement has reached stands still for this call. A note that begins in this call takes its start pitch as always, and a wavetable step acts as usual, so the register can still change. |
| What goes on | Wavetables with all their steps, also `add` and `reg`; pulse tables, `pwm_sweep`, the filter, and the volume. |
| When | In one player call: the first call of each row. At `speed: 2` a row of 6 frames has 12 calls, and 11 of them move the pitch. |
| Delays, durations and periods | They count only the calls that move. This holds for every `delay` of a pitch movement and for the `period` of a vibrato ([0007](0007-exact-vibrato-and-late-slides.md)). `delay` of a filter table and the steps of tables count all calls. A vibrato with `delay: 4` at 4 calls a row leaves the note in call 6 and not in call 5. A glide of 6 frames reaches its note in call 7 and not in call 6. |
| Which rows | Those of the grid that the voice plays at that moment. With `frames: [6, 7]` the rows have 6 and 7 calls in turn. |
| A track, section, pattern ([0009](0009-tempo-of-a-pattern.md)) or song with a grid of its own | It uses the rows and the `pitch_moves` of its own grid. Without the word there, the value is `every_call`. It is not taken from the song. |
| A section, track or pattern with a number or a ramp as tempo | It has no rows, so the pitch moves in every call. |
| An entry that `late` or `feel` moves | The rows do not move with it. |
| Notes that start inside a row | The rows count from the start of the grid and not from the note. |

The prototype differs: it uses the rows of the song for every voice and ignores the word in the tempo of a track. The product has to do what the table says, or refuse a place that it cannot play with a message. It must not ignore the word.

## Default

`pitch_moves: every_call`, as today. The 107 committed score files keep their bytes.

## Validation

A word, `every_call` or `between_rows`. `between_rows` needs a frame grid, because only a grid has rows, and rows of at least 2 frames.

## Cost

Measured on one score with three voices: 76 bytes, 68 cycles a call in the mean and 105 in the longest call. Lines: none.

## Decision

One word in the frame grid, for the pitch only.

- **No change:** 65 instead of 117 songs in the model.
- **A rest for pitch and pulse with a call for each:** the same 117 songs. It is shorter for pulse sweeps, but the second number describes one family of players, which [ADR-0001](../adr/0001-common-language.md) excludes.
- **One rest in the first call for everything:** 81 songs, because pulse sweeps rest elsewhere.
- **A field of each vibrato and slide:** the same fact in many places, and no song needs a mixture.

Left out, each as a named difference of the conversion:

- GoatTracker's pulse table also rests in the first call of the last row of every pattern. It would make the sound depend on where a pattern ends. This alone keeps 168 of 288 songs below 99.5 % by sound and registers, 160 of them with the default options, even if everything else is exact.
- The rule of DMC, Music Assembler and Future Composer (the call that reads an event). See [0003](0003-sidsource-1.9.md), "Left out".
- Songs whose rows have irregular lengths (84 of 288; 38 of the 117). The prototype counts rows of the song's grid only. Their rows are written as lengths in beats and do not rest where they should. The product needs them, see Meaning. A pattern can give them as a grid of its own ([0009](0009-tempo-of-a-pattern.md)).
