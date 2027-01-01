# 0007. A vibrato can name its period and its first rise in frames

Date: 2027-01-01

Status: Proposed

Decision record: [ADR-0025](../adr/0025-exact-vibrato-and-late-slides.md)

## Need

`rate` names a vibrato in cycles a second. The player rounds it to a multiple of four calls with `depth_reg`, and it ends at 12 Hz. Trackers count the calls of a swing, and they start it at different places: in the middle, one call early, or at one end, so that the pitch goes to one side of the note only.

## Songs

| Need | Songs |
| --- | --- |
| Period that is no multiple of four calls | 102 of 240 GoatTracker songs |
| Faster than 12 Hz | 42 of 323 decoded GoatTracker tunes; 20 of 117 decoded SID-Wizard songs |
| To one side of the note | up 8, down 4 of 117 SID-Wizard songs (instruments that the song plays) |
| Depth that grows while the note sounds | 11 of 117 SID-Wizard songs |

How the players start a swing, for a half period of `H` calls. Read in the source and measured in their own players:

| Player | Calls of the first rise |
| --- | --- |
| GoatTracker 2, SID-Wizard | `H / 2`, rounded down |
| SID Factory II (driver 11), CheeseCutter (command 2) | `H / 2` exactly: when `H` is odd, the first call moves half a step |
| CheeseCutter (command 5) | `H / 2`, rounded up |
| SID-Wizard, type "up" and "down" | `H` and 0 |

So one number describes all of them: the length of the first rise.

## What was tried

- `rate: 8.354` (6 calls) with `depth_reg: 30` plays 0, 15, 30, 15, 0, -15, -30, -15: a period of 8 calls. Another rounding would change existing scores ([ADR-0007](../adr/0007-existing-scores.md)).
- Looping `add` steps of a wavetable play any vibrato in register units exactly. They take the wavetable from the instrument, do not rest with `row_pause`, and do not follow the pitch of the note.
- **A slide that starts later** needs nothing. The importer reports 30 and 26 of 240 songs with a slide or glide "one call late". It writes the slide in a tie behind the attack. `with: { slide }` on the note moves from call 1, as the tracker does. A later start is `late` on a legato note, or `{ note: "+0", frames: 12 }, { add: -60, frames: 200 }` in a wavetable.
- **A depth that grows** is `fade` of 1.8, when it is defined for an exact period. A word of its own (`grow`) is not needed.

## Scenarios

All values come from the model of [spec 0003](0003-sidsource-1.9.md#meaning). They are distances from the note in register units, from call 0, at speed 1.

```gherkin
Scenario: a period of six calls
  Given vibrato { depth_reg: 30, period: 6 }
  Then the distances are 0, 10, 30, 10, -10, -30, -10, 10, 30

Scenario: the same swing as GoatTracker and SID-Wizard
  Given vibrato { depth_reg: 30, period: 6, rise: 1 }
  Then the distances are 0, 20, 0, -20, -40, -20, 0, 20, 0

Scenario: a period of eight calls is the same as with rate
  Given vibrato { depth_reg: 40, period: 8, delay: 2 }
  Then the distances are 0, 0, 0, 20, 40, 20, 0, -20, -40, -20, 0
  And vibrato { depth_reg: 40, rate: 6.2656, delay: 2 } plays the same today

Scenario: above the note only
  Given vibrato { depth_reg: 30, period: 6, rise: 3 }
  Then the distances are 0, 20, 40, 60, 40, 20, 0, 20

Scenario: below the note only
  Given vibrato { depth_reg: 30, period: 6, rise: 0 }
  Then the distances are 0, -20, -40, -60, -40, -20, 0, -20

Scenario: six calls at speed 4
  Given speed 4 and vibrato { depth_reg: 30, period: 3/2, rise: 1/4 }
  Then the distances in calls are 0, 20, 0, -20, -40, -20, 0, 20, 0

Scenario: a depth that fades in
  Given vibrato { depth_reg: 64, period: 8, fade: 8 }
  Then the distances are 0, 4, 12, 0, -16, -36, -60, -32, 0, 32, 64, 32, 0, -32, -64
```

## Text

```yaml
instruments:
  lead: { waveform: pulse, vibrato: { depth: 0.3, period: 6, delay: 12 } }
  siren: { waveform: saw, vibrato: { depth_reg: 40, period: 10, rise: 5 } }   # goes up and comes back, never below the note
```

## Meaning

| Field | Range | Meaning |
| --- | --- | --- |
| `vibrato.period` | frames, 2 to 1016 player calls | One full swing. Replaces `rate`. |
| `vibrato.rise` | 0 to half of `period`, in frames | The time until the pitch turns for the first time. Default: a quarter of `period`, the middle of the swing. 0 begins downwards. |
| `vibrato.fade` | as today, 1..255 frames | With `period`: call `k` of the movement, from 1, moves with the depth `D × k / fade`, at most `D`. |

Times count as [spec 0003](0003-sidsource-1.9.md#times-rows-and-lengths) says. `H` is half of the period in calls and `D` the depth in register units.

- **The swing.** Each call moves by `2 × D / H`. The pitch rises for `rise`, falls for `H` calls, rises for `H` calls, and so on. If the default rise is no whole number of calls (`H` odd), the first call moves half a step. The whole swing is `2 × D` high for every `rise`. So `depth` is the distance to each side with the default, and half of the height with `rise: 0` or half of the period.
- **Rounding.** The distance is a multiple of half a step. It is calculated as `half steps × D / H` and rounded down when it is written. It does not add up rounded steps, so every turn is exact. With `fade` the steps add up, because their size changes.
- **`depth_reg`** takes halves (`22.5`), because a tracker with an odd step and an odd `H` has such a depth.
- **`depth`** in semitones becomes register units at the pitch of the note, and again when a legato note changes the pitch. The swing goes on at its place.

**Merging.** `rate` or `period` with `rise` is one value. A note that names `rate` drops `period` and `rise` of the instrument; one that names `period` drops `rate`. All other fields merge one by one, as today. The result is validated after merging. `set.vibrato` replaces the whole vibrato and starts it again.

## Default

`rate` keeps its rounding, its range and its bytes. No `rise`: the middle of the swing.

## Validation

- `period` and `rate` together: `use rate or period`. One of them is required.
- `period` has to come to an even number of player calls: `period 7 is 7 player calls; a swing needs an even number`.
- `rise` needs `period`, and is at most its half.
- `fade` with a `rise` other than a quarter of the period, rounded down to a call: `a vibrato to one side cannot fade`. It would leave its side of the note.

## Cost

Estimates, not measured: `period` 30 bytes beside the code of `depth_reg`; `rise` 10; `fade` uses the code of today.

## Decision

Period and first rise in frames, beside the rate in Hz. A composer who wants a vibrato in time with the music can use them too.

- **`direction: up | down`:** a word for two of the cases above. The cases between them, which 102 songs need, would stay undefined or belong to one tracker.
- **`grow`:** `fade` says it. In a calculation over 250 calls it gives the same distances as a step that grows by a constant in each call, which is the growing type of SID-Wizard.
- **`delay` of a slide:** no song needs it, see above.
- **Exact rounding of `rate` in 1.9 scores:** the same text would sound different with another header.

Not known: whether the 11 songs hold notes whose depth grows for longer than the 255 frames of `fade`.

Left out: slides in cents. 5 of 323 GoatTracker tunes and 3 of 42 SID-Wizard songs have slides whose speed follows the note. `add` writes each of them exactly; a transposed pattern needs a second copy.
