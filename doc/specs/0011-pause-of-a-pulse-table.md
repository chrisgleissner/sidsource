# 0011. A pulse table can pause in one call of each row or once, and go on across an attack

Date: 2027-01-01

Status: Proposed

Decision record: [ADR-0029](../adr/0029-pause-of-a-pulse-table.md). The rules are in [spec 0003](0003-sidsource-1.9.md#pulse-tables).

## Need

In GoatTracker a pulse table stands still in the call in which the voice reads its next row, and in some calls where a command stands. An instrument without a pulse program leaves the running table on, across the attack. SIDSource moves a pulse table in every call and ends it at the attack.

## Songs

An exact model of the GoatTracker player compared songs with themselves, with `tables_end` and the pause of the pitch in place. "Pass" is 99.5 % by sound and by registers.

| How the text says the pauses | pass of 336 |
| --- | --- |
| pauses of the rows as steps, none for the pattern | 134 |
| the same, and `pause` | 211 |
| `row_pause` alone | 138 |
| one `row_pause` for the whole song, and `pause` | 307 |
| **`row_pause` for each instrument, and `pause`** | **335** |
| the same, when the table stops at an instrument without a pulse program | 296 |

These figures say what the movement of the table needs. They say nothing about the rest of a song.

**Played texts.** The reference played the converted texts of 276 of the 336 songs against the model of the original player, 3,000 calls. Counted are the calls in which the width of a sounding voice differs by more than 15 units:

| | with steps | with `row_pause`, `pause` and `pulsetable: continue` |
| --- | --- | --- |
| no such call | 62 songs | 196 songs |
| at most 15 (0.5 %) | 70 | 204 |

In the 72 others the texts of both kinds differ, so the cause lies elsewhere. In two of them the grid of the text has other rows than the song; the rest was not examined. 15 songs that were named as held below 99.5 % by the pauses: no wrong call in nine of them, 1 in one, and 178 to 6,560 in five.

A pulse table that stands still in one call of each row is not special to GoatTracker. Register traces show it in 37 of 117 tunes of DMC, 83 of 114 of GoatTracker 1, 20 of 115 of JCH NewPlayer, 20 of 116 of John Player and 10 of 114 of Music Assembler. Players without it show about 4 % false pauses.

## What was tried

- **Steps for the pauses of the rows.** After one `pause` in the notes, all later pauses in the steps come one call late.
- **Steps for everything.** Exact, and 153 of 288 songs then need more than the 255 steps of a table.
- **`set: { pulse_width }`** in the row of the pause. The table has counted the call, so each later turn of the sweep comes one call early.
- **`row_pause` with a jump into the rest of the table instead of `pause`.** Exact, when the jump goes to a short tail with the steps that are left, and a pattern that meets the table at another place gets a copy. In an earlier version of this spec the two texts did not play the same; here the reference compared every register of every call. 48 songs, every third one of those that play the width of the original and hold a pause, 1,500 calls, no call differs:

| | `pause` against the jump |
| --- | --- |
| lines | 4.6 % fewer in the median, from 0 to 32 % |
| characters | 3.3 % fewer in the median, from 2 % more to 33 % fewer |
| longest line | at most 120 in 45 songs in both; in three it is up to 249 with `pause`, in lines that the converter did not wrap |
| songs with at least 10 % fewer lines | 11 |

Examples: 298 lines and 22,460 characters instead of 441 and 33,500; 443 and 28,419 instead of 540 and 32,198; 540 and 38,569 instead of 564 and 39,508; 236 and 17,598 instead of 236 and 17,426.

## Scenarios

The instrument has `pulsetable: [{ set: 512 }, { add: 16, frames: 60 }]`, and the rows have 8 calls.

```gherkin
Scenario: a pause in each row
  Given row_pause: { pulsetable: 2 } and a held note
  Then the width in calls 0 to 9 is 512, 528, 544, 560, 576, 592, 592, 608, 624, 640

Scenario: a pause in the first call of each row
  Given row_pause: { pulsetable: 0 }
  Then the width in calls 0 to 9 is 512, 528, 544, 560, 576, 592, 608, 624, 624, 640

Scenario: one pause
  Given a tie with set: { pulsetable: pause } in call 8
  Then the width in calls 6 to 9 is 608, 624, 624, 640
  And it is the same with row_pause: { pulsetable: 0 }

Scenario: a table that goes on across an attack
  Given tables_end: next_attack, and a second note whose instrument has pulsetable: continue
  Then the width in calls 6 to 10 is 608, 624, 624, 640, 656

Scenario: a table that stood still in the restart
  Given no tables_end, and a second note whose instrument has pulsetable: continue
  Then the width in calls 4 to 9 is 576, 592, 592, 592, 592, 608
```

## Text

```yaml
instruments:
  lead:
    pulsetable: [{ set: 512 }, { add: 16, frames: 60 }]
    row_pause: { pulsetable: 2 }       # stands still two calls before the next row
    tables_end: next_attack
  echo: { waveform: pulse, adsr: [0, 4, 6, 8], pulsetable: continue }
groove: [C3@lead, { note: "~", set: { pulsetable: pause } }, E3@echo]
```

## Default

Absent: a pulse table moves in every call and ends at the attack, as today.

## Validation

- `row_pause` of an instrument: a mapping with `pulsetable`, a whole number 0 to 254. It needs a frame grid with a row that is long enough.
- `set: { pulsetable: pause }` on a tie or a legato note. On a new note: `a table that starts has nothing to hold`.
- An instrument with `pulsetable: continue` whose note can follow a table with the default end gets a lint finding: the table stands still from the release on.

## Cost

`row_pause`: 86 bytes, 77 cycles a call in the mean and 93 in the longest call, measured on one score with three voices. A score that uses the pause of the pitch already has the counter of the rows. `pause` and `pulsetable: continue`: 15 bytes each, estimated.

## Decision

`row_pause` in the instrument, beside that of the tempo, the word `pause` in `set`, and the word `continue` in place of a table.

- **`row_pause` inside the table**, as in an earlier version: with an instrument that keeps the table of another one, the pause has to be that of the new instrument. In one of six songs tried, the pause of the table gives 635 wrong calls and that of the instrument 360; the other five do not differ.
- **The jump instead of `pause`:** exact. Its text depends on the sweep and on the length of the note before it, so a change of either changes the tails.
- **A pause in every tie:** `C3*2` and `C3 ~` would sound different.
- **A pause in every n-th call of a note:** 227 of 288 songs, because the rows change under held notes.
- **One `row_pause` for pitch and tables, or one for all instruments:** 81 of 288 and 307 of 336 songs.
- **A pause at the end of a pattern:** the sound would change when a pattern is split.

Left out: pauses of the filter table, of `pwm_sweep` and of wavetables (no song of the sample needs them).
