# 0011. A pulse table can pause for one call, in each row or at a place in the notes

Date: 2027-01-01

Status: Proposed

Decision record: [ADR-0029](../adr/0029-pause-of-a-pulse-table.md)

## Need

A pulse sweep of GoatTracker stands still in one call of each row. It also stands still in the first call of the last row of a pattern, when no note starts there. A converted song without these pauses is ahead of the original by one step after each of them, until the next note. Spec [0002](0002-pitch-rests-on-the-row.md) gives the pitch its pause and leaves the pulse table to the steps of the table. That is not enough, as measured here.

## Songs

An exact model of the GoatTracker player compared 288 songs with themselves (first subtune, 3,000 frames or up to 9,000 calls), with `tables_end` and `pitch_moves` in place. "Pass" is 99.5 % by sound and by registers. The sample of the earlier specs left out 48 songs without saying so, because the model did not end on two of them. With them it has 336; the last column counts all.

| How the text says the pauses | pass of 288 | pass of 336 |
| --- | --- | --- |
| pauses of the rows as steps, none for the pattern (proposal of spec 0002) | 117 | 134 |
| the same, and the width corrected with `set: { pulse_width }` | 186 | 215 |
| the same, and `set: { pulsetable: pause }` | 184 | 211 |
| `row_pause` alone | 120 | 138 |
| one `row_pause` for the whole song, and `pause` | 262 | 307 |
| **`row_pause` for each table, and `pause`** (upper limit, see below) | **287** | **335** |

- The last song changes the instrument number under a held note, and with it the call of the pause. A `set: { pulsetable: { use, step } }` can say that.
- 86 of the 288 songs have rows of several lengths. They pass only when the rows of the text are the rows of the tracker ([spec 0002](0002-pitch-rests-on-the-row.md), Meaning).
- The model takes for granted that the text can say everything else. One thing needs care: in GoatTracker an instrument without a pulse program leaves the running pulse table on, across the attack. The converter of today drops this. If the table stops at such an attack, 36 of the 288 songs fall below the limit (40 of 336), whatever the pauses are. `continue: true` alone keeps the width and not the movement. The text can say it with an instrument whose table is the rest of the running table, with `continue: true` (tested by hand for one place). How many such instruments the songs need was not measured.
- 9 of the 288 songs (11 of 336) call the player several times a frame and have rows that are not a whole number of frames, such as 7 calls at `speed: 2`. `tempo.frames` cannot say these rows, so neither `pitch_moves` nor `row_pause` can follow them. The model does not show this either.
- A pulse table that stands still in one call of each row is not special to GoatTracker. Register traces of 50 s show it in 37 of 117 tunes of DMC (0 or 1 calls before the row), 57 of 107 of GoatTracker 2 and 83 of 114 of GoatTracker 1 (mostly 2 calls), 20 of 115 of JCH NewPlayer (2 calls), 20 of 116 of John Player (0 calls) and 10 of 114 of Music Assembler (1 call). Players without it show about 4 % false pauses. Spec 0002 calls the pause of the pulse table "GoatTracker's own"; these traces do not support that.

## What was tried

- **Steps for the pauses of the rows** (`{ add: 16, frames: 5 }, { add: 0, frames: 1 }`). After one `pause` in the notes, all later pauses in the steps come one call late. This is why 184 songs pass and not 287.
- **Steps for everything.** Each pause becomes a step, and a jump (`set: { pulsetable: { use, step } }`) goes to the right place after a pause of a pattern. It is exact, and the tables get too long: 153 of the 288 songs need more than the 255 steps of the player, 58 when the tables end where the longest note of the song ends, and 47 when sweeps of up to 8 units a call are left out. Calculated, not built.
- **`set: { pulse_width }`** in the row of the pause. The width is right, but the table has counted the call, so each later turn of the sweep comes one call early. The width also depends on the place of the sweep, so a pattern that is used again with another place needs a copy.
- **`row_pause` with a jump into a tail of the table instead of `pause`.** Exact, and within the limit of 255 steps. See Decision.
- **Importer, exporter and player** cannot help: the text has to say where the sweep stands still.

## Scenarios

The tests are in `sidsource/test/meaning/prototypePulsePause.test.mjs` of the prototype (branch `audit/pulse-pause`), which is not merged.

```gherkin
Scenario: a pause in the notes
  # test "set: { pulsetable: pause } holds the width for one call, and the table goes on where it stood"
  Given rows of 8 calls and a pulse table with set 512 and add 16
  When a note is held for four rows and the third row has set: { pulsetable: pause }
  Then the pulse width is 752 in calls 15 and 16, and 768 in call 17
  And the gate stays open

Scenario: the pause does not use up a call of the step
  # test "a pause does not use up a call of the step: a turn comes one call later"
  Given the steps set 512, add 16 for 9 frames, add -16 for 20 frames
  When the second row of the note has the pause
  Then calls 7 to 13 have 624, 624, 640, 656, 640, 624, 608

Scenario: a pause in each row
  # test "row_pause: 2 holds the width two calls before each row, and call 0 of a note still starts the table"
  Given rows of 8 calls and row_pause: 2
  When a note is held for two rows
  Then calls 0 to 7 have 512, 528, 544, 560, 576, 592, 592, 608
  And call 14 has the width of call 13

Scenario: both pauses
  # test "a pause and row_pause together: the pauses in the rows keep their calls"
  Given row_pause: 2 and a pause in the second row
  Then the table stands still in calls 6, 8, 14 and 22 and moves in all others

Scenario: no table runs
  # test "a pause without a running table changes nothing, now and for the next note"
  Given a note of an instrument without a pulse table
  When its second row has the pause
  Then every register is the same as with a plain tie, also in the next note

Scenario: an existing score
  # all committed scores, compiled before and after
  Given a score without the two words
  Then the compiled bytes are those of today
```

## Text

```yaml
instruments:
  lead:
    waveform: pulse
    adsr: [0, 6, 10, 2]
    pulsetable: { row_pause: 2, steps: [{ set: 512 }, { add: 16, frames: 30 }] }   # stands still in one call of each row, 2 calls before the next
patterns:
  a: { length: 0.25, groove: ["C3*15", { note: "~", set: { pulsetable: pause } }] }  # the sweep waits for one call here
```

Today the pauses of the rows are steps of their own, `{ add: 16, frames: 5 }, { add: 0, frames: 1 }, ...`, for one row length and one place of the note in the row.

A composer can use both: `row_pause` ties the speed of a sweep to the rows, and a pause in one voice moves its sweep against that of another voice with the same instrument.

## Meaning

| Subject | `row_pause: n` in a `pulsetable` | `set: { pulsetable: pause }` |
| --- | --- | --- |
| What it does | In one player call of each row the table does not act and its step does not count. The width stays. | The same, in call 0 of the entry. |
| When | `n` player calls before the next row; 0 is the first call of each row. | Once. The table goes on in the next call. |
| Call 0 of a note, or of a `set` that starts a table | The first step always acts. | Refused on a note with an attack, where the table starts. It excludes `{ use, step }`. |
| Rows of `n` calls or fewer | They have no pause. | - |
| No table runs | Nothing. | Nothing, also not later. |
| Both in the same call | One call, not two. | One call, not two. |
| Ramps (`to`), `every`, fractions, `wrap` | They count only the calls that move, so they end later. | The same. |
| `alternate`, `pwm_sweep` | `row_pause` is not allowed beside `alternate`. `pwm_sweep` has no table and goes on. | `pwm_sweep` goes on. With `alternate` the width of the call before stays. |
| Wavetable, filter, vibrato, slides | Go on. | Go on. |
| `tables_end: next_attack` | The pauses go on in the release and in the hard restart, as the table does. | Acts there too. In 1.8 this needs a tie with `set: { gate: false }` in place of the rest. With `set` on every entry (1.9, spec 0006) it can stand on the rest itself and on ties after it. |
| `tables_end: release` | After the release the table stands anyway. | Nothing. |
| `pitch_moves: between_rows` | Independent: the pitch rests in the first call, the table `n` calls before the row. With `n = 0` they rest together. | Independent. |
| Which rows, and a track, section, pattern or song with a grid of its own | The rows of the grid that the voice plays at that moment, as for `pitch_moves`. Rows count from the start of the grid and not from the note. | Its own entry decides. No grid is needed. |
| `speed` above 1 | Counts player calls, not frames: at `speed: 2` a row of 4 frames has 8 calls, and one of them stands still. | One player call. |
| `reset: false` | The place in the table is kept across the attack. The pauses follow the rows, so they do not move. | The place is kept, with the pause in it. |
| `continue: true` | The width is kept across the attack. | The same. |
| `{ use, step }` and jumps | `row_pause` belongs to the table where the note or the `set` starts, as `wrap` does. | Acts on the table that runs. |

### Together with the other parts of 1.9

The draft of SIDSource 1.9 (spec 0003 on branch `audit/lang19`, ac30afb0) reserves the word `pulse_moves` in the frame grid and names five rules.

| Rule of the draft | This spec |
| --- | --- |
| 1. Counts and validates as `pitch_moves`, in the same four places, and is not taken from another grid | **Differs in the place.** `row_pause` uses the same rows, but it is a field of the table. A word in the grid that means the first call gives 81 of 288 songs; a number in the grid 262; a number in the table 287. 26 songs have instruments whose tables rest in different calls. |
| 2. Does not depend on where a pattern ends | Met. A divided pattern sounds the same. |
| 3. Visible, and names no tracker | Met. |
| 4. A table that rests keeps its step and its remaining frames; `delay` is not affected | Met. |
| 5. Acts before the offsets of `key_track` | Met: a pause is a part of step 5 in the order of a call. |

The word `pulse_moves` does not fit, because `*_moves` stands for a word in the grid. The reservation can be dropped.

| Combination | Result |
| --- | --- |
| `row_pause` + `late` | The rows stay. A table that starts late rests in the same calls as one that starts in time. |
| `pause` + `late` | The pause moves with its entry. |
| `row_pause` + `tempo` of a pattern | The rows of the pattern count, in all four places of a grid. `row_pause` stays, because it belongs to the table. A pattern whose rows are all too short for it is not refused: it has no pause. |
| `pause` + `echo`, `follow` | The copy pauses too, as with every `set` today. |
| `pause` + `tables_end: { pulsetable: hard_restart }`, in the restart | The table has ended: nothing. |
| `pause` on a rest after a rest | Acts on a table that runs because of `tables_end`; otherwise nothing. No register is written for it. |
| `pulsetable` in `with` or `extends` | The table is replaced as a whole, with its `row_pause`. |
| Loop of the song | Not defined yet for a loop that is not a whole number of turns of `frames`. It has to be the same as for `pitch_moves`. |

None of these was run: 1.9 has no program yet.

The prototype differs in three places. It uses the rows of the song for every voice. It does not check a jump between tables with different `row_pause`. It was not tested with `alternate`.

## Default

Without the words every call moves the table, as today. All 107 committed score files compile to the same SID and PRG bytes with the prototype as without it (13 of the 214 compilations are refused, with the same message). The code of the 94 game builds that compile is the same too; 13 are refused, as before.

## Validation

- `row_pause`: a whole number of player calls, 0 to 254, and at least one row of the grid has to be longer: `row_pause: 8 needs a row of at least 9 player calls; the longest has 8`. It needs a frame grid: `row_pause in a pulsetable needs a frame grid: tempo: { frames, row }`.
- `set.pulsetable`: `expected pause or { use, step }`.

## Cost

One score with three voices:

| | bytes | cycles a call, mean | cycles, longest call |
| --- | --- | --- | --- |
| without | 2,125 | 1,365 | 2,462 |
| `row_pause` | +86 | +77 | +93 |
| `pause` | +61 | +21 | +27 |
| both | +147 | +94 | +118 |

A score that already uses `pitch_moves` has the counter of the rows.

Lines of the converted songs, measured with the converter of the prototype:

| 271 of the 288 songs, all that give a text in every form | median lines | more lines than `row_pause` alone: median, largest | over 500 | over 1,000 | pulse steps in a song, median, largest |
| --- | --- | --- | --- | --- | --- |
| pauses as steps, none for the pattern | 389 | 34, 467 | 103 | 24 | 176, 2,009 |
| the same and `pause` | 395 | 43, 530 | 108 | 24 | 176, 2,009 |
| `row_pause` alone | 340 | - | 82 | 19 | 34, 522 |
| **`row_pause` and `pause`** | **351** | **5, 154** | **83** | **20** | **34, 522** |
| `row_pause` and a jump | 411 | 28, 397 | 99 | 23 | 67, 548 |

A song has 10 `pause` entries in the median and at most 84. These are the lines of the unfinished converter: it does not write the songs with rows of several lengths as grids.

## Decision

Two words in existing places: `row_pause` beside `wrap` and `reset`, and `pause` as a value of `set.pulsetable`.

- **Steps with pauses, or steps with jumps:** not exact, or too many steps (see above).
- **`set: { pulse_width }`:** the turns of the sweep come too early, and patterns need copies.
- **A pause that depends on the end of a pattern:** the sound would change when a pattern is split. Rejected before.
- **A pause in every tie:** `C3*2` and `C3 ~` would sound different.
- **A pause in every n-th call of a note:** 227 of 288 songs, because the rows change under held notes.
- **One `row_pause` in `tempo`, beside `pitch_moves`:** 262 songs, because instruments of one song need different calls.
- **A `pause` for each row in place of `row_pause`:** an entry for each row, and the pause inside the row would break it into two.
- **A number of calls for `pause`:** no song needs more than one.
- **`row_pause` with a jump into a tail of the table, and no `pause`:** the strongest alternative. It is exact in the model and needs one word less in the language. In 195 of 271 songs it makes the text longer than `pause` does, by up to 376 lines, and never shorter. Compared with `row_pause` alone these songs grow by 45 lines in the median with jumps and by 11 with `pause`. The jump names a place in the sweep, so the text has to be changed when the sweep or the length of a note before it changes. `pause` does not depend on either.

**Conflict.** `pause` does not meet this sentence of [ADR-0005](../adr/0005-language-extensions.md): "A field or a value is added only when the current language cannot match existing songs precisely and nothing else helps." Once `row_pause` exists, the jump matches them. The reason for `pause` is [ADR-0004](../adr/0004-readable-text.md), "Repeated material appears once": the jump needs a copy of the rest of the table for each place. `row_pause` itself meets ADR-0005, because steps do not fit into the player for 47 to 153 of the 288 songs.

Left out: pauses of the filter table, of `pwm_sweep` and of wavetables (no song of the sample needs them), and the rule of DMC, Music Assembler and Future Composer, whose tunes rest in the call that reads an event. An importer for them could write `pause`; this was not measured.
