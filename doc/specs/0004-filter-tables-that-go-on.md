# 0004. A filter table can go on from the present filter, start later, wrap and run without a mode

Date: 2027-01-01

Status: Proposed

Decision record: [ADR-0024](../adr/0024-filter-tables-that-go-on.md). The rules are in [spec 0003](0003-sidsource-1.9.md#the-filter).

## Need

A filter table of a new note starts from fixed values: cutoff 0, resonance 8, low-pass. In the trackers the filter belongs to the SID. A new table often only adds to the cutoff that is there. It also starts one call after the gate, and the table before moves once more in that call ([measured](../../sidsource/doc/design/meaning.md)).

## Songs

| Need | Songs |
| --- | --- |
| Start from the present cutoff, resonance, mode and routing | 47 of 240 converted GoatTracker songs |
| Start later than the gate | In 9 of 20 GoatTracker songs of a model this alone is enough to fall below 99.5 % |
| A cutoff that runs through the end of its range | 6 of 240 |
| A voice in the filter and no mode | 7 of 435 SID Factory II songs, 2 of 78 SID-Wizard songs, no GoatTracker song of 336 |

One GoatTracker song was reported as "filter without a mode". Its text plays the filter registers of the original for 240 seconds with the means of 1.8, and its first real difference is the length of a hard restart. Ten GoatTracker songs switch the mode off with no voice in the filter, which `route: []` says.

## What was tried

SIDSource 1.8 refuses `continue`, `wrap` and `delay` in a filter table and `type: none` in a step.

- **Present values.** An importer can write them as a first step. That needs an instrument for each state that can come before the note, and it cannot be done where the value depends on the order of the patterns.
- **Later start.** A waiting first step (`{ add: 0, frames: 1 }`) takes the filter from the table before, which then misses its last move. For a pulse table the waiting step is exact, because the old pulse table ends with the attack, so the pulse table gets no `delay`.
- **Wrap.** `cutoff` steps can set the value behind the end, when the start value is known and the sweep meets its start again after a few rounds.
- **No mode.** `route: []` says "no voice in the filter". It does not say "a voice in the filter and no mode", which mutes that voice.

## Scenarios

Rows of 8 calls. Instrument `a` has `filtertable: [{ cutoff: 400, resonance: 3, type: bandpass }, { add: 8, frames: 60 }]`. Its note is followed by one of instrument `b` in call 8. In call 7 the cutoff is 456.

```gherkin
Scenario: a table goes on from the present filter
  Given b with filtertable: { continue: true, steps: [{ add: -8, frames: 30 }] }
  Then the cutoff from call 8 on is 448, 440, 432, band-pass with resonance 3

Scenario: a table starts later
  Given b with filtertable: { delay: 1, steps: [{ cutoff: 900, type: lowpass }, { add: 8, frames: 30 }] }
  Then the cutoff from call 8 on is 464, 900, 908, and the mode changes in call 9

Scenario: both
  Given b with filtertable: { continue: true, delay: 1, steps: [{ add: -8, frames: 30 }] }
  Then the cutoff from call 8 on is 464, 456, 448, also when b plays on another voice

Scenario: an attack cancels a table that waits
  Given b with delay: 12, and a note of a in call 16
  Then the cutoff from call 15 on is 520, 400, 408, 416
  And with rests in place of that note the table starts in call 20

Scenario: a sweep through the end
  Given filtertable: { wrap: true, steps: [{ cutoff: 2040 }, { add: 16, frames: 30 }] }
  Then the cutoff is 2040, 8, 24
```

## Text

```yaml
filtertable: { continue: true, delay: 1, steps: [{ add: -8, frames: 30 }] }
```

## Default

Absent: the table starts with the attack from fixed values, as today.

## Validation

- `delay`: 0..255 frames that come to a whole number of player calls. In another table: `delay is a field of filter tables`.
- A ramp `to` as the first step behind `continue: true`: the message of today for a ramp without a known start.
- A jump between tables with different `wrap`: the message that pulse tables have today.
- `reset: false` with `delay`: `a table that runs on across attacks has no start to delay`.

## Cost

Estimates: 60 bytes and 25 cycles a call together. `type: none` costs nothing. There is no prototype, and the gain of the parts is not measured.

## Decision

The words that pulse tables and vibrato already have, for the filter table.

- **A filter that every note continues** would change existing scores.
- **`delay` for all tables:** nothing needs it for pulse and wave tables.
- **A delay in the reference (`{ use, step, delay }`)** would be a second place for the same value.

Left out: SID Factory II holds the filter in call 0. With `continue: true` a waiting first step says this.
