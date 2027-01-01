# 0011. A pulse table can pause in one call of each row or once, and go on across an attack

Date: 2027-01-01

Status: Proposed

Decision record: [ADR-0029](../adr/0029-pause-of-a-pulse-table.md). The rules are in [spec 0003](0003-sidsource-1.9.md#pulse-tables).

## Need

In GoatTracker a pulse table stands still in the call in which the voice reads its next row, and in some calls where a command stands. An instrument without a pulse program leaves the running table on, across the attack. SIDSource moves a pulse table in every call and ends it at the attack.

## Songs

A model of the GoatTracker player compared songs with themselves, for up to 9,000 calls, with `tables_end` and the pause of the pitch in place. "Pass" is 99.5 % by sound and by registers.

| How the text says the pauses | pass of 336 |
| --- | --- |
| pauses of the rows as steps, none for the pattern | 134 |
| the same, and `pause` | 211 |
| `row_pause` alone | 138 |
| one `row_pause` for the whole song, and `pause` | 307 |
| **`row_pause` for each instrument, and `pause`** | **335** |
| the same, when the table stops at an instrument without a pulse program | 296 |

These figures say what the movement of the table needs. They say nothing about the rest of a song.

**Played texts.** The reference played the converted texts of 276 of the 336 songs, the other 60 could not be played, against the model of the original player, 3,000 calls each. The table counts only differences of more than 15 units of the 12-bit width, once for each call and voice with a sounding pulse waveform, without the first and the last 20 calls. In 155 songs the converter wrote no pause, or another one, for some instruments, and the measurement put in the pause that the song names. This is a comparison with a model, and neither with a player of 1.9 nor with the 99.5 % test:

| | with steps | with `row_pause`, `pause` and `pulsetable: continue` | the same, with `wrap: true` on every pulse table, and a continued voice that keeps its width |
| --- | --- | --- | --- |
| no such difference | 61 songs | 188 songs | 204 songs |
| at most 15 such differences | 68 | 198 | 211 |

**Every difference counted.** In the last column, with the small differences and the 20 calls at both ends:

| | songs |
| --- | --- |
| no difference at all | 168 |
| differences, all of them in the low digit, from the one-byte width of the packed player | 33 |
| other differences, at most 15 of them above 15 units | 10 |
| more than 15 differences above 15 units | 65 |

The packed player of GoatTracker can store the width in one byte, when all widths and speeds of its pulse tables are multiples of 16, and then writes this byte to both registers. So the low digit of the width repeats its high digit: 512 sounds as 514. When a sweep passes the end of the range, the carry goes round into the byte, and the width is 16 units further than in two bytes. Within the range the distance to the table is 0 to 15 units and does not grow.

The converter writes the widths of the table. 1.8 can say the widths that sound:

- `set`, `add` and `pulse_width` times 257/256, such as `{ set: 803.125 }, { add: 32.125, frames: 60 }`. The compiler of 1.8 plays this example with the widths of the one-byte model in all 40 calls that were compared.
- `set` and `pulse_width` end at 4094, and 4080 times 257/256 is 4095.9375. Such a `set` has to be 4094, which is one unit off, and the next `add` takes the other 1.9375. No song of the sample has this value.
- In the call in which a sweep passes the end, `add` gets 1/16 more upwards and 1/16 less downwards. Without it the width can be one unit off behind the end.

With the widths rewritten in this way, 39 of the songs that differ have no difference from the model in 3,000 calls, so 207 of 276 have none. 221 then have at most 15 differences above 15 units. The compiler of 1.8 accepts the rewritten pulse tables of the 39 songs; the whole texts need 1.9 and were played by the reference. The converter does not rewrite the widths yet. It has to read from the packed player whether it uses one byte: three songs have only multiples of 16 and use two.

Of the ten songs with other differences, two pass the end, one is 9 units ahead in 2,235 places, three are 1 unit away in 70 to 162, and four differ in 1 to 51 places. The causes of the last eight were not examined to the end.

**The model and the original.** 267 of the 276 songs are packed SID files, and 255 of them ran in the emulator. In 253 the model has the pulse width of the original in each of the calls 30 to 2,999, wherever a voice has the pulse waveform. In two it differs from the start, for a cause that is not known. The other 21 songs were compared with the model only. An earlier version of the model did not carry the bit round at the end of the range, which concerned 14 songs, and it took one byte for the three songs that use two. The comparisons above were repeated. Those of a song with itself, in the first table, were not.

55 songs stay wrong against the model, also with the rewritten widths. In 19 of them more than 15 calls also have another gate or waveform.

Five of the songs that stay wrong were looked at, up to the first call that differs:

| Song | Cause |
| --- | --- |
| 1, 2 | The song has rows of 12 calls, or of 5 and 4 in turn. The converter wrote rows of 8, or of 4, so each pause comes in another call |
| 3 | The song changes its rows between 6 and 7 calls. The converter wrote 6 |
| 4 | The pulse table jumps to a line that is a jump itself, and the player reads it as a width. The converter left this out; two `set` steps say it |
| 5 | A command starts a pulse table in a rest, and the next note goes on with it. `set` refuses `pulsetable` on a rest. `with: { pulsetable }` on the next note starts the table there, three calls later |

The first four are faults of the converter. The fifth is a limit of the language that one song shows, so it gets no form. An importer has to write `wrap: true` on each pulse table of GoatTracker, because its width counts through 4095.

**Songs that give no text today.** The converter writes each place at which a continued sweep arrives as a table and an instrument of its own. Two GoatTracker songs need 668 and 884 stored instruments for it, and the player holds 481. Joined by the loop in which their tables end, about 138 and 226 would be enough. This is an estimate, and no such text was built. `pulsetable: continue` is this case: the note of another instrument without a pulse program goes on with the running table, at its step, and the table stands still in the call of the attack, as in the source of the GoatTracker player. The instrument before needs `tables_end: next_attack`, because its table otherwise stands still from the restart on. Both songs also do not fit into the memory today.

A pulse table that stands still in one call of each row is not special to GoatTracker. Register traces show it in 37 of 117 tunes of DMC, 83 of 114 of GoatTracker 1, 20 of 115 of JCH NewPlayer, 20 of 116 of John Player and 10 of 114 of Music Assembler. Players without it show about 4 % false pauses.

## What was tried

- **Steps for the pauses of the rows.** After one `pause` in the notes, all later pauses in the steps come one call late.
- **Steps for everything.** This can say every pause, but 153 of 288 songs need more than the 255 steps of a table.
- **`set: { pulse_width }`** in the row of the pause. The table has counted the call, so each later turn of the sweep comes one call early.
- **`row_pause` with a jump into the rest of the table instead of `pause`.** The jump goes to a short tail with the steps that are left, and a pattern that meets the table at another place gets a copy. 48 songs were written in both ways by one program, and the reference compared every register of 10,000 calls (200 seconds). They are every third one of the songs that hold a `pause` and had no difference above 15 units from the width of the model, in its earlier version. `row_pause` is in both texts, so the figures are those of `pause` alone.

| | songs |
| --- | --- |
| both texts play the same registers | 37 |
| the text with jumps differs in 3 to 7,320 calls | 11 |

**What the jump cannot say.** In three of the 11 a pause meets another place of the table in each pass of the loop. A jump goes to a fixed step, so a text of one pass cannot hold it. Played for 10,000 calls. The first three columns compare the width of the text with `pause` with the model, which has the widths of the packed original in these three songs in all calls from 30 to 9,999. They count every call with any difference in a sounding pulse voice. The last one compares the two texts with each other, in all registers:

| Song | Calls with another width, `pause` | Size in units | Above 15 units | Calls in which the two texts differ |
| --- | --- | --- | --- | --- |
| 1 | 3,362 | 2 | 0 | 5,262 |
| 2 | 9,729 | 6 to 14, and more behind an end | 464 | 7,320 |
| 3 | 18 | 53 | 18 | 582 |

In songs 1 and 2 the one-byte width of the packed player explains every difference, and the text with the rewritten widths has none in 10,000 calls, so the pauses are at the right calls. The 18 calls of song 3 are not explained.

The cause in the other eight was not examined.

| In the 37 songs | median | range |
| --- | --- | --- |
| pauses in the text | 11 | 1 to 55 |
| tails that the jumps need | 5 | 1 to 23 |
| copies of patterns that the jumps need | 0, more than 0 in 12 songs | 0 to 8 |
| fewer lines with `pause` | 4.7 % | 0.3 to 24.7 %, at least 10 % in 5 songs |
| fewer characters with `pause` | 4.8 % | 0.6 to 32.1 % |

The longest line is at most 120 in 35 songs; in two the converter did not wrap a line with `pause`.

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

Scenario: the width goes on without a table
  Given a first note with pulse_width: 700 and no pulse table, and a second one whose instrument has pulsetable: continue and pulse_width: 900
  Then the width stays 700

Scenario: a grid without a pause
  Given rows of 1 call and row_pause: { pulsetable: 0 }
  Then the score is refused with "row_pause.pulsetable: 0 needs a row of at least 2 player calls"
  And with tempo { frames: [1, 4] } a held note plays 512, 512, 528, 544, 560, 576, 576, 592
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

- `row_pause` of an instrument: a mapping with `pulsetable`, a whole number 0 to 254. Each grid in which a note of the instrument starts has to be a frame grid with a row that is long enough.
- `set: { pulsetable: pause }` on a tie or a legato note. On a new note: `a table that starts has nothing to hold`.
- An instrument with `pulsetable: continue` whose note can follow a table with the default end gets a lint finding: the table stands still from the release on.

## Cost

`row_pause`: 86 bytes, 77 cycles a call in the mean and 93 in the longest call, measured on one score with three voices. A score that uses the pause of the pitch already has the counter of the rows. `pause` and `pulsetable: continue`: 15 bytes each, estimated.

## Decision

`row_pause` in the instrument, beside that of the tempo, the word `pause` in `set`, and the word `continue` in place of a table.

- **`row_pause` inside the table**, as in an earlier version: with an instrument that keeps the table of another one, the pause has to be that of the new instrument. In one of six songs tried, the pause of the table gives 635 wrong calls and that of the instrument 360; the other five do not differ.
- **The jump instead of `pause`:** it plays the registers of the text with `pause` where a song meets each pause at a known place of the table. Its text depends on the sweep and on the length of the notes before it, so a change of either changes the tails and the copies. Where the place differs in each pass, as in three of 48 songs, it does not. The word is proposed for this precision. That it saves 4.7 % of the lines in the median is a side effect.
- **A pause in every tie:** `C3*2` and `C3 ~` would sound different.
- **A pause in every n-th call of a note:** 227 of 288 songs, because the rows change under held notes.
- **One `row_pause` for pitch and tables, or one for all instruments:** 81 of 288 and 307 of 336 songs.
- **A pause at the end of a pattern:** the sound would change when a pattern is split.

Left out: pauses of the filter table, of `pwm_sweep` and of wavetables (no song of the sample needs them).
