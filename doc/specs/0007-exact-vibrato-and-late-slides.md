# 0007. A vibrato can name its period and its first rise

Date: 2027-01-01

Status: Proposed

Decision record: [ADR-0027](../adr/0027-exact-vibrato.md). The rules are in [spec 0003](0003-sidsource-1.9.md#vibrato).

## Need

`rate` names a vibrato in cycles a second. The player rounds it to a multiple of four calls with `depth_reg`, and it ends at 12 Hz. Trackers count the calls of a swing, start it at different places.

## Songs

| Need | Songs |
| --- | --- |
| Period that is no multiple of four calls | 164 of 336 GoatTracker songs |
| Faster than 12 Hz | 42 of 323 decoded GoatTracker tunes; 20 of 117 decoded SID-Wizard songs |
| To one side of the note | up 8, down 4 of 117 SID-Wizard songs |

How the players start a swing, for a half period of `H` calls. Read in the source and measured in their own players:

| Player | Calls of the first rise |
| --- | --- |
| GoatTracker 2, SID-Wizard | `H / 2`, rounded down |
| SID Factory II (driver 11), CheeseCutter (command 2) | `H / 2` exactly: when `H` is odd, the first call moves half a step |
| CheeseCutter (command 5) | `H / 2`, rounded up |
| SID-Wizard, type "up" and "down" | `H` and 0 |

So one number, the length of the first rise, describes all of them.

## What was tried

- `rate: 8.354` (6 calls) with `depth_reg: 30` plays a period of 8 calls. Another rounding would change existing scores.
- Looping `add` steps of a wavetable play any vibrato in register units. They take the wavetable from the instrument, do not rest with `row_pause`, and do not follow the pitch of the note.
- **A slide that starts later** needs nothing. `with: { slide }` on the note moves from call 1, as the tracker does. A tie after two calls with `set: { slide: { add: 12 } }` starts it later: 0, 0, 0, 12, 24.

## Scenarios

`depth_reg: 30`; the values are distances from the note.

```gherkin
Scenario: a period of 6 calls
  Given period: 6
  Then calls 0 to 8 are 0, 10, 30, 10, -10, -30, -10, 10, 30

Scenario: the start of GoatTracker and SID-Wizard
  Given period: 6, rise: 1
  Then calls 0 to 8 are 0, 20, 0, -20, -40, -20, 0, 20, 0

Scenario: above the note only, and below it only
  Given period: 6, rise: 3
  Then calls 0 to 7 are 0, 20, 40, 60, 40, 20, 0, 20
  And with rise: 0 they are 0, -20, -40, -60, -40, -20, 0, -20

Scenario: six calls at speed 4
  Given speed: 4, period: 3/2 and rise: 1/4
  Then the values are those of period 6 and rise 1 at speed 1

Scenario: a note that names another speed
  Given an instrument with depth_reg: 30, period: 6, rise: 1 and a note with vibrato: { rate: 5 }
  Then calls 0 to 7 are 0, 10, 20, 30, 20, 10, 0, -10, as rate: 5 plays in 1.8

Scenario: a vibrato of a pattern
  Given fx: { vibrato: { period: 6, depth_reg: 30, rise: 1 } } and an instrument without vibrato
  Then calls 0 to 5 are 0, 20, 0, -20, -40, -20

Scenario: an instrument that extends another one
  Given root with vibrato { depth_reg: 30, rate: 5, delay: 3 } and a child with vibrato { depth_reg: 40, rate: 5 }
  Then calls 0 to 4 are 0, 13, 27, 40, 27, as in 1.8: the delay is not inherited
```

## Text

```yaml
vibrato: { depth_reg: 30, period: 6 }                 # a whole swing in 6 frames
vibrato: { depth_reg: 30, period: 6, rise: 3 }        # above the note only
```

## Default

Absent: `rate` with its rounding, as today.

## Validation

- `period` and `rate` together: `use rate or period`. One of them is required, after the note's vibrato is merged into that of the instrument.
- `period 7 is 7 player calls; a swing needs an even number`.
- `vibrato.period needs depth_reg`, `vibrato.fade needs rate`, `rise needs period`, `vibrato.rise is between 0 and half of the period`.

## Cost

Estimates: 60 bytes and up to 30 cycles for each voice. There is no prototype.

## Decision

Period and first rise in frames, beside the rate in Hz. A composer who wants a vibrato in time with the music can use them too.

- **`direction: up | down`:** a word for two of the cases above. The cases between them would belong to one tracker.
- **`grow`, a depth that grows in each frame**, as in an earlier version of this spec: see below.
- **`period` with a depth in semitones:** the trackers that count calls count register units. It can be added later without a break.
- **`delay` of a slide:** 1.8 says it with a tie, see above.

Left out: slides in cents. `add` says each of them in register units; a transposed pattern needs a second copy.

## A vibrato that grows: evidence, not in 1.9

11 of 117 SID-Wizard songs let the depth grow while the note sounds, and no GoatTracker song of 336. In the traces of the 11 songs, the first swing of 71 notes in five songs can be read. A start depth, a period, a first rise and a growth a frame give the steps of all 71, within one register unit (2,653 calls). 125 more runs begin inside another movement and were not judged, among them all runs of four songs.

1.8 says it with the steps themselves: a wavetable `{ note: "+0" }` and then `{ add: 12, calls: 1 }`, `{ add: 14, calls: 1 }` and so on. The steps are register units, so one table serves every pitch, and the compiler of 1.8 plays 0, 12, 26, 10, -8, -28, -50, -26, 0, 28, 58. The table has one step for each call of the longest note, 37 in the mean of the 71 runs, and where the instrument has a pitch program, both have to be written as one: the increments are added to its `add` steps. With steps of +32 the first two become +44 and +46, and the compiler of 1.8 plays the sum at two pitches. A `note` step starts from the note again, so the steps behind it need the distance that is reached there, and the program may need a version for some pitches. `fade` does not say it: it starts from no depth and misses these songs by 18 cents and more.

One tracker has the movement, and no text that becomes shorter was shown. The field can be added later without a break, when several songs show a gain with equal registers.
