# 0004. A filter table can go on from the present filter, start later, wrap and run without a mode

Date: 2027-01-01

Status: Accepted

Decision record: [ADR-0024](../adr/0024-filter-tables-that-go-on.md). The rules are in [spec 0003](0003-sidsource-1.9.md#the-filter).

## Need

A filter table of a new note starts from fixed values: cutoff 0, resonance 8, low-pass. In the trackers the filter belongs to the SID. A new table often only adds to the cutoff that is there. It also starts one call after the gate, and the table before moves once more in that call ([measured](../../sidsource/doc/design/meaning.md)).

## Songs

| Need | Songs |
| --- | --- |
| Start from the present cutoff, resonance, mode and routing | 47 of 240 converted GoatTracker songs |
| Start later than the gate | In 9 of 20 GoatTracker songs of a model this alone is enough to fall below 99.5 % |
| A cutoff that runs through the end of its range | 6 of 240 |
| A table of another voice goes on with the voices that are in the filter, and its own voice is not among them | 9 of 336, model of the player, 3,000 calls |
| A voice in the filter and no mode | 7 of 435 SID Factory II songs, 2 of 78 SID-Wizard songs; in four of them the first row of an instrument's filter program has no mode |

**No mode.** In the traces of four SID Factory II songs, 3,000 calls each, the mode is off for one call 169, 260, 223 and 70 times. Each time the gate of a voice that is in the filter rises one call earlier, and the mode returns one call later. The decoded modules show what writes it. In each of the 722 calls the cutoff, the resonance and the routing are those of one filter row that names no passband, and the next row names one. This row is the first one of the filter program of one instrument in two of the songs, of two in the third and of three in the fourth. So the row of the instrument's program sounds when the mode is off. Its place in the program does not prove what started it. With the filter start of these instruments switched off in the decoded modules, 718 of the mutes are gone. At the other four, in the first song, a filter command in the pattern starts the same row as well. SID Factory II plays the first row one call after the gate. In SIDSource the first step comes in the call of the gate, and `delay: 1` gives the later start. In the other five songs the mode is off in one to five single calls, or for longer stretches of which the cause was not examined.

## What was tried

SIDSource 1.8 refuses `continue`, `wrap` and `delay` in a filter table, and `type: none`.

- **Present values.** An importer can write them as a first step. That needs an instrument for each state that can come before the note, and it cannot be done where the value depends on the order of the patterns.
- **Later start.** A waiting first step (`{ add: 0, frames: 1 }`) takes the filter from the table before, which then misses its last move. For a pulse table the waiting step says the later start without this fault, because the old pulse table ends with the attack, so the pulse table gets no `delay`.
- **No mode.** In 1.8 a `set` that names `cutoff` and `route` and no `type` switches the mode off, but only in a voice without a filter table, and it then holds the filter. While the own table runs, `set` changes only what it names, and the mode stays: the compiler plays cutoff 508, `$D417` $82 and band-pass. Where the SID has a `filter_env`, the mode of that stays too, also in a voice without a filter table. A table cannot say it in a step.
- **Wrap.** `cutoff` steps can set the value behind the end, when the start value is known and the sweep meets its start again after a few rounds.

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

Scenario: a delay at speed 2
  Given speed: 2, rows of 4 frames and b with delay: 2
  Then the older table moves in calls 8 to 11, and the new one starts in call 12

Scenario: the present filter is read when the delay is over
  Given a in voice 1, and in call 8 a tie with set: { cutoff: 700 } there and b with filtertable: { continue: true, delay: 2, steps: [{ add: 3, frames: 30 }] } in voice 2
  Then the cutoff from call 8 on is 708, 716, 719, 722

Scenario: set starts a table in its own call
  Given b with delay: 12 in call 8, and in call 16 a tie with set: { filtertable: { use: t } } where t is { cutoff: 700 }, { add: 1, frames: 30 }
  Then the cutoff from call 16 on is 700, 701, 702, 703, 704, 705, and the table of b never starts
  And when t has a delay of its own, the score is refused

Scenario: a sweep through the end
  Given filtertable: { wrap: true, steps: [{ cutoff: 2040 }, { add: 16, frames: 30 }] }
  Then the cutoff is 2040, 8, 24

Scenario: no mode in the first step
  Given filtertable: [{ cutoff: 500, type: none, route: [1] }, { type: lowpass, add: 8, frames: 30 }] and two notes
  Then the mode is low-pass in call 7, none in call 8 and low-pass in call 9, and voice 1 is in the filter in all three

Scenario: no mode while the own table runs
  Given a tie in call 8 with set: { type: none } in the voice of a
  Then the cutoff from call 8 on is 464, 472, without a mode

Scenario: a new table has its own mode
  Given voice 2 with [{ cutoff: 400, type: none, route: [2] }, { add: 8, frames: 80 }], and in call 8 a note of an instrument with [{ cutoff: 700, route: [2] }]
  Then the mode is none in call 7 and low-pass in call 8, with cutoff 700 and voice 2 in the filter
  And when the new table has continue: true and steps: [{ add: 3, frames: 80 }], the cutoff in call 8 is 459, without a mode

Scenario: set beside a table that waits
  Given a first note with filtertable: { delay: 1, steps: [{ cutoff: 900, type: lowpass }, { add: 8, frames: 60 }] } and set: { cutoff: 500, route: [1] }
  Then the cutoff from call 0 on is 500, 900, 908, and the mode is on from call 1

Scenario: the voices in the filter are taken over
  Given voice 1 with [{ cutoff: 400 }, { add: 8, frames: 80 }], without route, and in call 8 a note in voice 2 with { continue: true, steps: [{ add: 3, frames: 80 }] }
  Then the cutoff from call 7 on is 456, 459, 462, and only voice 1 is in the filter

Scenario: a table that a rest hands back is the source
  Given voice 1 with a held note and [{ cutoff: 800, type: highpass, resonance: 5 }, { add: -6, frames: 80 }]
  And voice 2 with a note in call 4 and [{ cutoff: 400, type: bandpass, resonance: 3, route: [2] }, { add: 8, frames: 80 }], and a rest in call 8
  And voice 3 with a note in call 8 and { continue: true, steps: [{ add: 3, frames: 80 }] }
  Then the cutoff from call 7 on is 424, 761, 764, 767, and from call 8 on the filter is high-pass with resonance 5 and only voice 1 in it

Scenario: a table that starts in the same call is not the source
  Given the routing scenario above, and in call 8 also a note in voice 1 with [{ cutoff: 900, type: bandpass }, { add: 8, frames: 80 }]
  Then the cutoff from call 7 on is 456, 459, 462, low-pass, and only voice 1 is in the filter

Scenario: a set gives the new table its first values
  Given voice 1 with [{ cutoff: 400, resonance: 3, type: bandpass }, { add: 8, frames: 80 }], in call 8 a note there with [{ add: 8, frames: 80 }] and set: { cutoff: 610, resonance: 7, type: highpass, route: [2] }
  And in call 8 a note in voice 2 with { continue: true, steps: [{ add: 3, frames: 80 }] }
  Then the cutoff from call 7 on is 456, 613, 616, and from call 8 on high-pass with resonance 7 and only voice 2 in the filter
  And with set: { cutoff: 610 } the cutoff is the same, band-pass with resonance 3 and only voice 1 in the filter

Scenario: two tables go on in the same call
  Given the scenario above with every field in the set, and in call 8 also a note in voice 3 with { continue: true, steps: [{ add: 3, frames: 80 }] }
  Then the cutoff from call 7 on is 456, 613, 616, and from call 8 on high-pass with resonance 7 and only voice 2 in the filter

Scenario: a handback that wrote nothing is not the source
  Given voice 2 with a note in call 0 and [{ cutoff: 800, type: highpass, resonance: 5 }, { add: -6, frames: 80 }] and tables_end: { filtertable: next_attack }
  And voice 1 with a note in call 4 and [{ cutoff: 400, type: bandpass, resonance: 3, route: [1] }, { add: 8, frames: 80 }], and a rest in call 8
  And in call 8 a note in voice 2 with [{ cutoff: 900, type: lowpass }] and one in voice 3 with { continue: true, steps: [{ add: 3, frames: 80 }] }
  Then the cutoff from call 7 on is 424, 427, 430, band-pass with resonance 3 and only voice 1 in the filter

Scenario: set.filtertable keeps the mode
  Given voice 2 with [{ cutoff: 400, type: none, route: [2] }, { add: 8, frames: 80 }], and in call 8 a tie with set: { filtertable: { use: t } } where t is [{ cutoff: 700, route: [2] }]
  Then the cutoff in calls 7 and 8 is 456 and 700, without a mode in both

Scenario: the last table has gone
  Given the same, and in call 8 also a note without a filter table in voice 1
  Then the cutoff from call 7 on is 456, 459, 462, low-pass, and only voice 1 is in the filter
```

## Text

```yaml
filtertable: { continue: true, delay: 1, steps: [{ add: -8, frames: 30 }] }
```

## Default

Absent: the table starts with the attack from fixed values, as today.

## Validation

- `delay`: 0..255 frames that come to a whole number of player calls. In another table: `delay is a field of filter tables`. In a table that `set.filtertable` names: `set.filtertable starts a table in the call of its entry; this table has delay`.
- A ramp `to` as the first step behind `continue: true`: the message of today for a ramp without a known start.
- A jump between tables with different `wrap`: the message that pulse tables have today.
- `reset: false` with `delay`: `a table that runs on across attacks has no start to delay`.

## Cost

Estimates: 60 bytes and 25 cycles a call together. There is no prototype, and the gain of the parts is not measured.

## Decision

The words that pulse tables and vibrato already have, for the filter table.

- **A filter that every note continues** would change existing scores.
- **`delay` for all tables:** nothing needs it for pulse and wave tables.
- **A delay in the reference (`{ use, step, delay }`)** would be a second place for the same value.

- **The routing of `continue` as the absence of `route`**, so that the new voice would be filtered too: the model of the GoatTracker player keeps the voices that are in the filter. Other trackers were not tested for this.

Left out: SID Factory II holds the filter in call 0. With `continue: true` a waiting first step says this.
