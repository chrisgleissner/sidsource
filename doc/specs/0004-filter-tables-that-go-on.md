# 0004. A filter table can go on from the present filter, start later, wrap and run without a mode

Date: 2027-01-01

Status: Proposed

Decision record: [ADR-0022](../adr/0022-filter-tables-that-go-on.md)

## Need

A filter table of a new note starts from fixed values: resonance 8, low-pass, no named channels. In the trackers the filter belongs to the SID. A new table often only adds to the cutoff that is there. It also starts one call after the gate, and the table before moves once more in that call ([measured](../../sidsource/doc/design/meaning.md)).

## Songs

| Need | Songs |
| --- | --- |
| Start from the present cutoff, resonance, mode and routing | 47 of 240 converted GoatTracker songs |
| Start later than the gate | In 9 of 20 GoatTracker songs of a model the filter that is one call early is alone enough to fall below 99.5 %. In three songs, emulated with a waiting step for the filter and the pulse table together, the match rose by 2.6 to 4.9 points |
| A cutoff that runs through the end of its range | 6 of 240 |
| No filter mode | 10 of 323 decoded GoatTracker tunes, 2 of 117 decoded SID-Wizard songs |

The numbers of the first and the third row are losses that `lift` reports. They were read again from its raw output.

## What was tried

SIDSource 1.8 refuses `continue`, `wrap` and `delay` in a filter table and `type: none` in a step. A `set` without `type` on a voice without a filter table gives no mode in 1.8; with `type: none` a 1.9 score says it by name.

- **Present values.** An importer can write them as a first step. That needs an instrument for each state that can come before the note. It cannot be done where the value depends on the order of the patterns.
- **Later start.** A waiting first step (`{ add: 0, frames: 1 }`) takes the filter from the table before, which then misses its last move. GoatTracker moves the cutoff in steps of 8 units, above the tolerance of 4. For a **pulse** table the waiting step is exact, because the old pulse table ends with the attack. So the pulse table gets no `delay`.
- **Wrap.** `cutoff` steps can set the value behind the end, when the start value is known and the sweep meets its start again after a few rounds.
- **No mode.** `route: []` says "no voice in the filter". It does not say "a voice in the filter and no mode", which mutes that voice.

## Scenarios

All values come from the model of [spec 0003](0003-sidsource-1.9.md#meaning). Rows have 8 calls, the speed is 1, and the hard restart has 2 frames. Instrument `a` has the steps `{ cutoff: 400, resonance: 3, type: bandpass }` and `{ add: 8, frames: 30 }`. A C3 with `a` is followed by a C3 with `b`.

```gherkin
Scenario: a table goes on from the present filter
  Given b has filtertable { continue: true, steps: [{ add: -8, frames: 30 }] }
  Then the cutoff is 456 in the last call of the first note
  And it is 448, 440 and 432 in calls 0, 1 and 2 of the second note
  And resonance 3 and the band-pass stay

Scenario: a table that starts one call later
  Given b has filtertable { delay: 1, steps: [{ cutoff: 900, type: lowpass }, { add: 8, frames: 30 }] }
  Then the cutoff is 464 with the band-pass in call 0 of the second note, and 900 with the low-pass in call 1

Scenario: both together
  Given b has filtertable { continue: true, delay: 1, steps: [{ add: -8, frames: 30 }] }
  Then the cutoff is 464, 456 and 448 in calls 0, 1 and 2 of the second note

Scenario: another voice drives the filter
  Given voice 1 holds a note with a, and b starts on voice 2 with { continue: true, delay: 1, steps: [{ add: -8, frames: 30 }] }
  Then the cutoff is 464, 456 and 448 in calls 0, 1 and 2 of b: both starts read the value at the end of the call before

Scenario: no table in between
  Given a note with a, then a note without a filter table, then b with continue: true and add: -8
  Then b begins with 448, 440 and 432: the last cutoff, 456, is remembered while no table drives the filter

Scenario: a delay of one call at speed 2
  Given speed 2, rows of 4 frames and the table of the third scenario with delay: 1/2
  Then the cutoff is 448 in the last call before b, and 456, 448 and 440 in calls 0, 1 and 2

Scenario: a sweep runs through the end of its range
  Given filtertable { wrap: true, steps: [{ cutoff: 2040 }, { add: 16, frames: 30 }] }
  Then the cutoff is 2040, 8 and 24 in calls 0, 1 and 2

Scenario: no mode
  Given the filter step { cutoff: 400, type: none, route: [1] }
  Then bits 4 to 6 of $D418 are 0, $D417 routes channel 1, and the cutoff is 400
```

## Text

```yaml
instruments:
  open: { waveform: saw, filtertable: [{ cutoff: 300, resonance: 10 }, { add: 12, frames: 60 }] }
  close: { waveform: saw, filtertable: { continue: true, delay: 1, steps: [{ add: -6, frames: 90 }] } }
```

## Meaning

| Field | Place | Meaning |
| --- | --- | --- |
| `continue: true` | mapping of a filter table, also in `tables` | The start of the table keeps cutoff, resonance, mode and the channels that `route` has named. A step replaces what it names. |
| `delay: 0..255` | the same | The table starts this many frames after the attack, also a part of a frame such as `1/2`. Until then the filter does what it would do if the note had not started. |
| `wrap: true` | the same | The cutoff counts modulo 2048 and is not limited to 0..2047. The same word as in a pulse table. |
| `type: none` | filter step, `set` | No mode. Cutoff, resonance and routing are written. A routed voice is not heard. |

- **States, sampling and order** are those of [spec 0003](0003-sidsource-1.9.md#the-states-of-a-filter-table): what "the present filter" is when another voice drives it or no table runs, what cancels a pending table, and when offsets are added. A table without `continue` counts from 0, as today.
- **`set.filtertable`** starts with the named step in call 0, as today. It ignores `delay` and keeps `continue` and `wrap` of the table.
- **References.** `{ use: x }` takes `continue`, `delay` and `wrap` from the named table, as it takes `reset`.

## Default

`continue: false`, `delay: 0`, `wrap: false`, and a `type` as today. Scores without the fields keep their bytes.

## Validation

- `delay`: 0..255 frames that come to a whole number of player calls. In a pulse table: `delay is a field of filter tables; start this table with { add: 0, frames: <n> }`. In a wavetable: `delay is a field of filter tables; the first step says what sounds until then`.
- A ramp `to` as the first step behind `continue: true`: the message of today for a ramp without a known start.
- A jump between tables with different `wrap`: the message that pulse tables have today.
- `reset: false` with `delay`: `a table that runs on across attacks has no start to delay`.

## Cost

Estimates, not measured: `continue` 15 bytes; `delay` 40 bytes and 25 cycles a call; `wrap` 5 bytes; `type: none` nothing.

## Decision

The words that pulse tables and vibrato already have, for the filter table.

- **A filter that every note continues** would change existing scores.
- **`delay` for all tables** would be the same word everywhere, but nothing needs it for pulse and wave tables.
- **A delay in the reference (`{ use, step, delay }`)** would be a second place for the same value.

Left out: SID Factory II holds the filter in call 0. With `continue: true` a waiting first step says this.
