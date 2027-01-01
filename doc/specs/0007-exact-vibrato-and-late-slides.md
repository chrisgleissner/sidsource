# 0007. A vibrato can name its period in frames and its direction, and a slide can start later

Date: 2027-01-01

Status: Proposed

Decision record: [ADR-0025](../adr/0025-exact-vibrato-and-late-slides.md)

## Need

`rate` names a vibrato in cycles a second. The player rounds it to a multiple of four calls with `depth_reg`, and it ends at 12 Hz. Trackers count the calls of a swing. They also have vibratos that go to one side of the note only or grow while the note sounds. Slides and glides start one call later than in SIDSource in some players. `vibrato` has `delay` for this; `slide` and `portamento` do not.

## Songs

| Need | Songs |
| --- | --- |
| Period that is no multiple of four calls | 102 of 240 GoatTracker songs |
| Faster than 12 Hz | 42 of 323 decoded GoatTracker tunes; 20 of 117 decoded SID-Wizard songs |
| To one side of the note | up 4, down 8 of 117 SID-Wizard songs (instruments that the song plays) |
| Depth that grows without end | 11 of 117 SID-Wizard songs. CheeseCutter has it too; 0 of 15 examples use it |
| Slide, glide that starts one call later | 30 and 26 of 240 GoatTracker songs |

## What was tried

- `rate: 8.354` (6 calls) with `depth_reg: 30` plays 0, 15, 30, 15, 0, -15, -30, -15: a period of 8 calls. Changing the rounding would change existing scores that use such a rate ([ADR-0007](../adr/0007-existing-scores.md)).
- Looping `add` steps of a wavetable play any vibrato in register units exactly. They take the wavetable from the instrument, do not rest with `pitch_moves`, do not follow the pitch of the note, and a vibrato that starts on a held row needs a table for each waveform.
- A slide that starts later can be split into a tie of one call and a second tie with `set`. That gives two entries for each slide.

## Scenarios

All values are worked out by hand. They are distances from the note in register units, from call 0, at speed 1.

```gherkin
Scenario: a period of six calls
  Given vibrato { depth_reg: 30, period: 6 }
  Then the distances are 0, 20, 40, 20, 0, -20, 0, 20, 40

Scenario: a period of eight calls is the same as with rate
  Given vibrato { depth_reg: 40, period: 8, delay: 2 }
  Then the distances are 0, 0, 0, 20, 40, 20, 0, -20, -40, -20, 0
  And vibrato { depth_reg: 40, rate: 6.2656, delay: 2 } plays the same today

Scenario: upwards only
  Given vibrato { depth_reg: 60, period: 6, direction: up }
  Then the distances are 0, 20, 40, 60, 40, 20, 0, 20

Scenario: a depth that grows
  Given vibrato { depth_reg: 20, period: 4, grow: 4 }
  Then the distances are 0, 20, -4, -32, 0, 36, -4

Scenario: a slide and a glide that start later
  Given slide { add: 10, delay: 1 }
  Then the distances are 0, 0, 10, 20
  And portamento { add: 40, delay: 1 } over 100 units gives 0, 0, 40, 80, 100

Scenario: the delay counts the calls that move
  Given rows of 4 calls with pitch_moves: between_rows and slide { add: 10, delay: 1 }
  Then the distances are 0, 0, 10, 20, 20, 30, 40, 50
```

## Text

```yaml
instruments:
  lead: { waveform: pulse, vibrato: { depth: 0.3, period: 6, delay: 12 } }
  siren: { waveform: saw, vibrato: { depth_reg: 40, period: 10, direction: up, grow: 2 } }
  dive: { waveform: tri, slide: { add: -30, delay: 4 } }
```

## Meaning

| Field | Range | Meaning |
| --- | --- | --- |
| `vibrato.period` | 2..508 frames | One full swing, in frames as the other times of the player. Replaces `rate`. |
| `vibrato.direction` | `both`, `up`, `down` | Side of the note. Default `both`, which begins upwards. |
| `vibrato.grow` | above 0, up to 255 | Register units by which the depth grows in each frame, without end. |
| `slide.delay`, `portamento.delay` | 0..255 frames | As `vibrato.delay`: the movement begins in call `delay` + 1. In the mappings with `add` only. |

**The steps.** `P` is the period in calls (`period` × `speed`), `D` the depth in register units, and `H = P / 2`.

- `both`: each call moves by `4 × D / P`. The pitch rises for `H / 2` calls, rounded up, then falls for `H` calls, then rises for `H` calls, and so on. When `H` is odd, the swing of `2 × D` lies half a step higher than the note.
- `up`: each call moves by `2 × D / P`. The pitch rises for `H` calls and falls for `H` calls. The depth is the largest distance from the note. `down` is the mirror image.
- The player adds the step in units of 1/256 and writes whole units, rounded down.
- `depth` in semitones becomes register units at the pitch of the note: the distance from the note to the pitch `depth` above it. It is calculated again when a legato note changes the pitch. The vibrato goes on at its place.
- `grow: g` at speed `s`: call `k` of the movement, from 0, uses the depth `D + g × k / s`. The depth stops growing at 4095.

**Merging.** A vibrato of a note merges over that of the pattern or the instrument, field by field as today. `period` and `rate` are one value in two units: the one that the note names replaces the other. `set.vibrato` replaces the whole vibrato and starts it again.

**Slides.** During the delay the pitch stays where it is: on the note, or at the pitch that a glide comes from. A legato note does not start the delay of a running slide again.

## Default

`rate` keeps its rounding, its range and its bytes. `direction: both`; no `grow`; `delay: 0`.

## Validation

- `period` and `rate` together: `use rate or period`. One of them is required.
- `period × speed` must be an even whole number: `period 7 is 7 player calls; a swing needs an even number`.
- `grow` and `fade` together: `use fade or grow`. `grow` and `direction` need `period`.
- `delay` in `slide: { depth, speed }`: `delay needs slide: { add }`.

## Cost

Estimates, not measured: `period` 30 bytes beside the code of `depth_reg`; `direction` 10; `grow` 35 bytes and 25 cycles for each voice; `delay` 30 bytes and 15 cycles for each voice.

## Decision

Period in frames beside the rate in Hz. A composer who wants a vibrato in time with the music, or the same on PAL and NTSC tables, has use for it too.

- **Exact rounding of `rate` in 1.9 scores:** the same text would sound different with another header, which [ADR-0008](../adr/0008-language-versions.md) excludes.
- **A higher limit of `rate`:** not needed beside `period`.
- **The name `swing` for the direction:** taken by the rhythm.

Left out: slides in cents. 5 of 323 GoatTracker tunes and 3 of 42 SID-Wizard songs have slides whose speed follows the note. `add` writes each of them exactly; a transposed pattern needs a second copy. [ADR-0005](../adr/0005-language-extensions.md) allows a field only when "the current language cannot match existing songs precisely".
