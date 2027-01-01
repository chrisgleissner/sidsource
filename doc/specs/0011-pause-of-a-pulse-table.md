# 0011. A pulse table can pause in one call of each row, and go on across an attack

Date: 2027-01-01

Status: Proposed

Decision record: [ADR-0029](../adr/0029-pause-of-a-pulse-table.md)

## Need

A pulse sweep of GoatTracker stands still in one call of each row. It also stands still in the first call of the last row of a pattern, when no note starts there. A converted song without these pauses is ahead of the original by one step after each of them, until the next note. Spec [0002](0002-pitch-rests-on-the-row.md) gives the pitch its pause and leaves the pulse table to the steps of the table. That is not enough, as measured here.

**In short.** `row_pause: n` in a pulse table is added. `pulsetable: continue` is added for tables that go on across an attack. The pause at a single place, `set: { pulsetable: pause }`, was designed and built as a prototype, and is left out: a jump into the rest of the table says it exactly, and `pause` saves 8.8 % of the lines, below the limit of 10 % in [ADR-0030](../adr/0030-readable-text-can-justify-an-extension.md).

## Songs

An exact model of the GoatTracker player compared 288 songs with themselves (first subtune, 3,000 frames or up to 9,000 calls), with `tables_end` and the pause of the pitch (0002) in place. "Pass" is 99.5 % by sound and by registers. The sample of the earlier specs left out 48 songs without saying so, because the model did not end on two of them. With them it has 336; the last column counts all.

| How the text says the pauses | pass of 288 | pass of 336 |
| --- | --- | --- |
| pauses of the rows as steps, none for the pattern (proposal of spec 0002) | 117 | 134 |
| the same, and the width corrected with `set: { pulse_width }` | 186 | 215 |
| the same, and `set: { pulsetable: pause }` | 184 | 211 |
| `row_pause` alone | 120 | 138 |
| one `row_pause` for the whole song, and the single pauses | 262 | 307 |
| **`row_pause` for each table, and the single pauses**, as `pause` or as a jump (upper limit, see below) | **287** | **335** |

- The last song changes the instrument number under a held note, and with it the call of the pause. A `set: { pulsetable: { use, step } }` can say that.
- 86 of the 288 songs have rows of several lengths. They pass only when the rows of the text are the rows of the tracker ([spec 0002](0002-pitch-rests-on-the-row.md), Meaning).
- The model takes for granted that the text can say everything else. One thing needs care: in GoatTracker an instrument without a pulse program leaves the running pulse table on, across the attack. The converter of today drops this. If the table stops at such an attack, 36 of the 288 songs fall below the limit (40 of 336), whatever the pauses are. `continue: true` alone keeps the width and not the movement. The text can say it with an instrument whose table is the rest of the running table, with `continue: true` (tested by hand for one place). In the traces of the model 197 of 336 songs have such attacks while the width moves. A song needs 27 such instruments in the median and up to 1,194, one for each place where an attack can meet the table. `pulsetable: continue` says it with one word and saves about 12 % of the lines in the median (estimated with two lines for each instrument).
- 9 of the 288 songs (11 of 336) call the player several times a frame and have rows that are not a whole number of frames, such as 7 calls at `speed: 2`. `tempo.frames: [7/2]` says them in 1.9 ([0003](0003-sidsource-1.9.md#times-rows-and-lengths)). The model does not show this either.
- A pulse table that stands still in one call of each row is not special to GoatTracker. Register traces of 50 s show it in 37 of 117 tunes of DMC (0 or 1 calls before the row), 57 of 107 of GoatTracker 2 and 83 of 114 of GoatTracker 1 (mostly 2 calls), 20 of 115 of JCH NewPlayer (2 calls), 20 of 116 of John Player (0 calls) and 10 of 114 of Music Assembler (1 call). Players without it show about 4 % false pauses. Spec 0002 calls the pause of the pulse table "GoatTracker's own"; these traces do not support that.

## What was tried

- **Steps for the pauses of the rows** (`{ add: 16, frames: 5 }, { add: 0, frames: 1 }`). After one `pause` in the notes, all later pauses in the steps come one call late. This is why 184 songs pass and not 287.
- **Steps for everything.** Each pause becomes a step, and a jump (`set: { pulsetable: { use, step } }`) goes to the right place after a pause of a pattern. It is exact, and the tables get long: 153 of the 288 songs need more than 255 steps, 58 when the tables end where the longest note of the song ends. Calculated, not built. The player takes more than 255 steps in all since 1.8 has pages; 255 is the limit of one table. So this way is not impossible for these songs, as an earlier version of this spec said.
- **`set: { pulse_width }`** in the row of the pause. The width is right, but the table has counted the call, so each later turn of the sweep comes one call early. The width also depends on the place of the sweep, so a pattern that is used again with another place needs a copy.
- **`row_pause` with a jump into a tail of the table instead of `pause`.** Exact. This is the way that remains for single pauses.
- **Importer, exporter and player** cannot help: the text has to say where the sweep stands still.

## Scenarios

The tests are in `sidsource/test/meaning/prototypePulsePause.test.mjs` of the prototype (branch `audit/pulse-pause`), which is not merged. The scenarios of `continue`, of a track and of rows of half a frame come from the model of [spec 0003](0003-sidsource-1.9.md#meaning).

```gherkin
Scenario: a pause in each row
  # test "row_pause: 2 holds the width two calls before each row, and call 0 of a note still starts the table"
  Given rows of 8 calls and row_pause: 2
  When a note is held for two rows
  Then calls 0 to 7 have 512, 528, 544, 560, 576, 592, 592, 608
  And call 14 has the width of call 13

Scenario: the rows of a track
  Given a track with rows of 5 calls and row_pause: 0
  Then the width stands still in calls 5 and 10, whatever the rows of the song are

Scenario: rows of half a frame
  Given speed 2, rows of 7/2 frames and row_pause: 2
  Then the table stands still in calls 5, 12 and 19

Scenario: a table goes on across an attack
  Given a with the steps set 512, add 16 and tables_end: next_attack, and b with pulsetable: continue
  When a note of 8 calls with a is followed by a note with b
  Then the width is 608 and 624 in the restart, and 640, 656, 672 from the attack

Scenario: an existing score
  # all committed scores, compiled before and after
  Given a score without row_pause and without pulsetable: continue
  Then the compiled bytes are those of today
```

## Text

```yaml
instruments:
  lead:
    waveform: pulse
    adsr: [0, 6, 10, 2]
    pulsetable: { row_pause: 2, steps: [{ set: 512 }, { add: 16, frames: 30 }] }   # stands still in one call of each row, 2 calls before the next
  answer: { waveform: pulse, adsr: [0, 6, 10, 2], pulsetable: continue }   # no sweep of its own: that of the note before goes on
```

Today the pauses of the rows are steps of their own, `{ add: 16, frames: 5 }, { add: 0, frames: 1 }, ...`, for one row length and one place of the note in the row.

`row_pause` ties the speed of a sweep to the rows.

A single pause is a jump to the step that is due, in a copy of the rest of the table: `{ note: "~", set: { pulsetable: { use: lead_rest, step: 0 } } }`. Its first step is `{ add: 0, frames: 1 }`.

## Meaning

Rows, clocks and the order of a call are those of [spec 0003](0003-sidsource-1.9.md#times-rows-and-lengths). `row_pause` has the meaning that it has for the pitch ([0002](0002-pitch-rests-on-the-row.md)): in one call of each row, `n` player calls before the next row, the movement stands still; 0 is the first call of the row.

| Subject | `row_pause: n` in a `pulsetable` |
| --- | --- |
| In the pause | The table does not act and its step does not count. The width stays. |
| First call of a note, or of a `set` that starts a table | The first step acts, also in a pause. |
| Ramps (`to`), `every`, fractions, `wrap` | They count only the calls that move, so they end later. |
| `alternate`, `pwm_sweep` | `row_pause` is not allowed beside `alternate`. `pwm_sweep` has no table and goes on. |
| Wavetable, filter, vibrato, slides | Go on. |
| `tables_end: next_attack` | The pauses go on in the release and in the hard restart, as the table does. |
| A section, a track or a song with a grid of its own | The rows of the grid that the voice plays at that moment. Rows count from the start of the grid and not from the note. |
| `reset: false` | The place in the table is kept across the attack. The pauses follow the rows. |
| `{ use, step }` and jumps | `row_pause` belongs to the table where the note or the `set` starts, as `wrap` does. |
| `pulsetable` in `with` or `extends` | The table is replaced as a whole, with its `row_pause`. |

`pulsetable: continue` stands in an instrument in place of a table:

- At the attack the pulse table that runs on the voice goes on with its step, its remaining calls, its `row_pause` and its width. Without a running table the voice keeps its width.
- A table that stood still in the hard restart (`tables_end`) goes on from there. One that ended at a release does not start again; its width stays.
- The `key_track` of the table follows the new note. `tables_end` of the new instrument counts from now on.
- It excludes `pulse_width`, `pwm_sweep` and `alternate` in the same instrument.
- It is the word of `continue: true` in a table. There only the width goes on, here the table too. `reset: false` keeps the place only while the instrument stays the same.

The prototype differs in three places. It uses the rows of the song for every voice. It does not check a jump between tables with different `row_pause`. It has no `pulsetable: continue`.

## Default

Without the words every call moves the table, and each attack ends it, as today. All 107 committed score files compile to the same SID and PRG bytes with the prototype as without it (13 of the 214 compilations are refused, with the same message). The code of the 94 game builds that compile is the same too; 13 are refused, as before.

## Validation

- `row_pause`: a whole number of player calls, 0 to 254, and at least one row of the grid has to be longer: `row_pause: 8 needs a row of at least 9 player calls; the longest has 8`. It needs a frame grid: `row_pause in a pulsetable needs a frame grid: tempo: { frames, row }`.
- `pulsetable`: `expected steps, a reference or continue`.

## Cost

One score with three voices:

| | bytes | cycles a call, mean | cycles, longest call |
| --- | --- | --- | --- |
| without | 2,125 | 1,365 | 2,462 |
| `row_pause` | +86 | +77 | +93 |

A score that already uses `row_pause` for the pitch has the counter of the rows. `pulsetable: continue` is not built; estimate: 15 bytes.

Lines of the converted songs, measured with the converter of the prototype:

| 271 of the 288 songs, all that give a text in every form | median lines | more lines than `row_pause` alone: median, largest | over 500 | over 1,000 | pulse steps in a song, median, largest |
| --- | --- | --- | --- | --- | --- |
| pauses as steps, none for the pattern | 389 | 34, 467 | 103 | 24 | 176, 2,009 |
| the same and `pause` | 395 | 43, 530 | 108 | 24 | 176, 2,009 |
| `row_pause` alone | 340 | - | 82 | 19 | 34, 522 |
| **`row_pause` and `pause`** | **351** | **5, 154** | **83** | **20** | **34, 522** |
| `row_pause` and a jump | 411 | 28, 397 | 99 | 23 | 67, 548 |

In all 336 songs, compared in pairs: `row_pause` and `pause` against steps with `pause` saves 12.2 % of the lines and 16.7 % of the characters in the median of the 236 songs that differ. `pause` against a jump saves 8.8 % and 8.5 % in the median of 233 songs; 99 of them save 10 % or more.

A song has 10 single pauses in the median and at most 84. These are the lines of the unfinished converter: it does not write the songs with rows of several lengths as grids.

## Decision

`row_pause` beside `wrap` and `reset`, and the word `continue` in place of a table.

- **Steps with pauses:** 211 of 336 songs, because the steps come one call late behind a single pause.
- **Steps for everything:** exact. 153 of 288 songs then need more than 255 steps. Its length as text was not measured; already the steps for the rows alone make the texts 12 % longer.
- **`set: { pulse_width }`:** the turns of the sweep come too early, and patterns need copies.
- **A pause that depends on the end of a pattern:** the sound would change when a pattern is split. Rejected before.
- **A pause in every tie:** `C3*2` and `C3 ~` would sound different.
- **A pause in every n-th call of a note:** 227 of 288 songs, because the rows change under held notes.
- **One `row_pause` in `tempo` for pitch and tables, or one for all tables:** 81 and 262 of 288 songs, because the tables of one song rest in different calls. The word and its rule are still one.
- **A `pause` for each row in place of `row_pause`:** an entry for each row, and the pause inside the row would break it into two.
- **`set: { pulsetable: pause }`:** exact, and shorter than the jump in every song that differs, but by less than the limit of ADR-0030. With `pause` the text would not have to change when the sweep or the length of a note before it changes; with a jump it does. The design and the prototype are kept on the branch `audit/pulse-pause` (commit 42b98284). If the maintainer sets the limit at 5 %, it comes back.
- **`tables_end: { pulsetable: next_table }` for tables that go on across an attack:** it would stand in each instrument whose table runs, and the instrument that keeps the table would not show it.

Left out: pauses of the filter table, of `pwm_sweep` and of wavetables (no song of the sample needs them), and the rule of DMC, Music Assembler and Future Composer, whose tunes rest in the call that reads an event.
