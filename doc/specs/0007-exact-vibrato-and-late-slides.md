# 0007. A vibrato can name its period, its first rise and its growth

Date: 2027-01-01

Status: Proposed

Decision record: [ADR-0027](../adr/0027-exact-vibrato.md). The rules are in [spec 0003](0003-sidsource-1.9.md#vibrato).

## Need

`rate` names a vibrato in cycles a second. The player rounds it to a multiple of four calls with `depth_reg`, and it ends at 12 Hz. Trackers count the calls of a swing, start it at different places, and one lets it grow while the note sounds.

## Songs

| Need | Songs |
| --- | --- |
| Period that is no multiple of four calls | 164 of 336 GoatTracker songs |
| Faster than 12 Hz | 42 of 323 decoded GoatTracker tunes; 20 of 117 decoded SID-Wizard songs |
| To one side of the note | up 8, down 4 of 117 SID-Wizard songs |
| Depth that grows while the note sounds | 11 of 117 SID-Wizard songs |

How the players start a swing, for a half period of `H` calls. Read in the source and measured in their own players:

| Player | Calls of the first rise |
| --- | --- |
| GoatTracker 2, SID-Wizard | `H / 2`, rounded down |
| SID Factory II (driver 11), CheeseCutter (command 2) | `H / 2` exactly: when `H` is odd, the first call moves half a step |
| CheeseCutter (command 5) | `H / 2`, rounded up |
| SID-Wizard, type "up" and "down" | `H` and 0 |

So one number, the length of the first rise, describes all of them.

**Growing vibrato.** The traces of the 11 songs hold 71 notes whose first swing can be read. `period`, `rise` and `grow` give the steps of all 71, within one register unit (2,653 calls, five songs). 125 more runs begin inside another movement and were not judged, among them all runs of four songs.

## What was tried

- `rate: 8.354` (6 calls) with `depth_reg: 30` plays a period of 8 calls. Another rounding would change existing scores.
- Looping `add` steps of a wavetable play any vibrato in register units. They take the wavetable from the instrument, do not rest with `row_pause`, and do not follow the pitch of the note.
- **`fade` for the growing vibrato**, as an earlier version of this spec said: wrong. It starts from no depth, and SID-Wizard starts from the depth of the instrument. It misses the 11 songs by 18 cents and more.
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

Scenario: a vibrato that grows
  Given depth_reg: 20, period: 8, rise: 2 and grow: 4
  Then calls 0 to 10 are 0, 12, 26, 10, -8, -28, -50, -26, 0, 28, 58
```

## Text

```yaml
vibrato: { depth_reg: 30, period: 6 }                 # a whole swing in 6 frames
vibrato: { depth_reg: 30, period: 6, rise: 3 }        # above the note only
vibrato: { depth_reg: 20, period: 8, grow: 4 }        # 4 units deeper in each frame
```

## Default

Absent: `rate` with its rounding, as today.

## Validation

- `period` and `rate` together: `use rate or period`. One of them is required, after the note's vibrato is merged into that of the instrument.
- `period 7 is 7 player calls; a swing needs an even number`.
- `vibrato.period needs depth_reg`, `vibrato.fade needs rate; with period write grow`, `vibrato.rise is between 0 and half of the period`.
- `grow`: 1..255 units a frame.

## Cost

Estimates: 70 bytes and up to 40 cycles for each voice. There is no prototype.

## Decision

Period and first rise in frames, and a growth, beside the rate in Hz. A composer who wants a vibrato in time with the music can use them too.

- **`direction: up | down`:** a word for two of the cases above. The cases between them would belong to one tracker.
- **`fade: { from, frames }`:** it ends after 255 frames and at 4,095 units, and the growing vibrato does not.
- **`period` with a depth in semitones:** the trackers that count calls count register units. It can be added later without a break.
- **`delay` of a slide:** 1.8 says it with a tie, see above.

Left out: slides in cents. `add` writes each of them exactly; a transposed pattern needs a second copy.
