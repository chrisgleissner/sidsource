# 0001. The wavetable and the pulse table of a note can go on until the next attack

Date: 2027-01-01

Status: Proposed

Decision record: [ADR-0019](../adr/0019-tables-until-the-next-attack.md)

## Need

When the gate closes, SIDSource stops the wavetable and the pulse table of the note. In the players of GoatTracker 2, SID-Wizard, SID Factory II and CheeseCutter both tables go on after a release, and the wavetable also goes on in a hard restart ([measured](../../sidsource/doc/design/meaning.md)). In GoatTracker the pulse table does so too. A converted arpeggio or pulse sweep therefore stands still for the last one to three calls before each note, and in every release tail.

## Songs

- 220 of 240 GoatTracker songs have a pulse table that still moves in a hard restart, 210 a wavetable.
- An exact model of the GoatTracker player compared 288 songs with themselves (first subtune, 3,000 frames or up to 9,000 calls). When the only difference is that both tables stand in the restart, 43 songs keep 99.5 % by sound and by registers. The other 245 need this change, whatever else is corrected.
- SID-Wizard and SID Factory II stop the pulse table in the restart only, and SID-Wizard the filter table of the same voice too. Of 117 decoded SID-Wizard songs of HVSC, 113 have a pulse table that moves together with a hard restart, 84 a filter table. Two or three calls before each note are wrong there with a single word for all tables.
- After a release: 86 of 93 songs of four trackers move for more than 0.5 % of the heard calls.

## What was tried

- **Release.** `{ note: "~", set: { gate: false } }` keeps the tables running. It works, and it replaces each rest by an entry of its own.
- **Hard restart.** The restart can be written as a tie: `{ note: "~", len: "1/12", set: { gate: false, adsr: [0, 15, 0, 0] } }` before each note, and `hard_restart: { frames: 0, regate: true }`. On 12 songs, 10 compiled. Their sound match was within 1.5 points of the field in 9 and 3.1 points lower in one. The lines grew by a factor of 1.3 to 3.5, median 1.9 (219 to 583, 655 to 2,020). Nine of the ten got longer by more than half, and the bar structure of the patterns is lost. This breaks [ADR-0004](../adr/0004-readable-text.md).
- **`reset: false`** on a pulse table keeps it running, but also across the attack, and there is no such setting for the wavetable.
- **Importer and exporter** cannot help: the difference is in SIDSource's own player.
- **Changing the player for everybody** would change 23 of 51 examined scores, without a gain for the language ([ADR-0021](../adr/0021-changes-before-version-1.md)).

The language can express the songs today. The reason for the field is the length and the structure of the text: the ties make 47 % of the lines in the median of ten songs. This is above the limit of 10 % in [ADR-0030](../adr/0030-readable-text-can-justify-an-extension.md).

## Scenarios

The tests are in `sidsource/test/meaning/prototypeMovement.test.mjs` of the prototype ([pull request 146](https://github.com/chrisgleissner/sidsource/pull/146)), which is not merged.

```gherkin
Scenario: a pulse sweep goes on through a hard restart
  # test "tables_end: next_attack keeps the pulse table moving through a hard restart, with the gate closed"
  Given rows of 8 calls and an instrument with the steps set 512, add 16 and tables_end: next_attack
  When two notes follow each other
  Then the pulse width of calls 0 to 7 is 512, 528, 544, 560, 576, 592, 608, 624
  And the gate is closed in calls 6 and 7
  And call 8 starts again at 512

Scenario: both tables go on after a rest
  # test "tables_end: next_attack keeps both tables moving after a rest, until the next attack"
  Given the same instrument with a wavetable that changes between pulse and saw every 4 calls
  When a note of 8 calls is followed by a rest of 8 calls
  Then both tables move in all 16 calls, and the gate stays closed from call 8

Scenario: an existing score
  # test "without tables_end, and with tables_end: release, a score keeps its bytes and its tables stand in the restart"
  Given the instrument without tables_end
  Then the compiled bytes are those of today

Scenario: a wavetable step with gate: true in the release
  # test to be written; the prototype gives these values
  Given a wavetable of 4 calls pulse and 4 calls saw with gate: true, in a loop, and tables_end: next_attack
  When a note of 8 calls is followed by a rest of 8 calls
  Then the control register is $41 four times, $21 four times, $40 four times and $20 four times

Scenario: a restart with a waveform of its own
  # test to be written; the prototype does not do this yet
  Given the same instrument, and a next note whose instrument has hard_restart { frames: 2, wave: noise }
  Then the control register is $80 in the two calls of the restart
  And the pulse width still moves in both calls
```

## Scenarios of SIDSource 1.9

```gherkin
Scenario: the pulse table stops in the restart and goes on after a release
  # test to be written; worked out by hand
  Given rows of 8 calls, hard_restart 2 frames, the steps set 512, add 16 and tables_end: { wavetable: next_attack, pulsetable: hard_restart }
  When a note of 8 calls is followed by a rest of 8 calls and another note
  Then the pulse width of calls 0 to 7 is 512, 528, 544, 560, 576, 592, 608, 624
  And of calls 8 to 13 it is 640, 656, 672, 688, 704, 720
  And in calls 14 and 15 it is 720
  And call 16 starts again at 512

Scenario: the filter table stops in the restart
  # test to be written; worked out by hand
  Given rows of 8 calls, hard_restart 2 frames, a filter table with cutoff 400 and add 8, and tables_end: { filtertable: hard_restart }
  When two notes follow each other
  Then the cutoff of calls 0 to 7 is 400, 408, 416, 424, 432, 440, 440, 440
  And call 8 starts again at 400
```

## Text

```yaml
instruments:
  lead:
    waveform: pulse
    adsr: [0, 6, 10, 2]
    pulsetable: [{ set: 512 }, { add: 16, frames: 30 }]
    tables_end: next_attack      # the sweep also moves in the release and in the hard restart
```

One word stands for all three tables. For the filter table it matters only when an older table of another voice still runs. A mapping names each table:

```yaml
tables_end: { wavetable: next_attack, pulsetable: hard_restart, filtertable: hard_restart }
```

Today the same sound needs, for each note, `C3*2/3` and `{ note: "~", len: "1/12", set: { gate: false, adsr: [0, 15, 0, 0] } }`.

## Meaning

The value names the event that ends the table. What an ended table holds is the same as at a release today: the wavetable takes the step that is due in that call, the pulse table and the filter keep the value of the call before.

| Value | The table ends |
| --- | --- |
| `release` | at a release: a rest, `gate_off`, or the first call of the hard restart. `set: { gate: false }` and a table step with `gate: false` are no release ([spec 0003](0003-sidsource-1.9.md#the-order-of-a-call)) |
| `hard_restart` | in the first call of the next hard restart. With `hard_restart: { frames: 0 }` there are no such calls, and the table goes on until the attack |
| `next_attack` | at the next attack |

A mapping names `wavetable`, `pulsetable` and `filtertable`. A table that it leaves out behaves as today.

A filter table does not stop at a release. Today the release hands the filter back to an older table that still runs, and without one the table goes on. So its values mean:

| `filtertable` | At the release | In the hard restart of its voice |
| --- | --- | --- |
| `release` | as today: an older table gets the filter back | goes on as today |
| `hard_restart` | keeps the filter | holds cutoff, resonance, mode and routing from the first call |
| `next_attack` | keeps the filter | goes on |

After the attack the rules of today decide who drives the filter.

`tables_end` belongs to the instrument of the note whose tables run. The instrument of the next note does not matter.

The next table describes `next_attack`, and `hard_restart` up to the first call of the restart.

| Situation | What happens |
| --- | --- |
| Release by a rest or `gate_off` | The gate closes. Wavetable and pulse table go on. |
| Hard restart of the next note | The gate closes and the restart ADSR is written. Both tables go on until the attack. |
| A wavetable step with `gate: true` after the release or in the restart | The gate stays closed. The other fields of the step act as usual. |
| The next note has `hard_restart.wave` or `hard_restart.test` | The restart has the control register until the attack. With `wave` it holds this waveform. With `test` and no `wave` it holds the waveform that sounds when the restart begins, together with the test bit, as today. The pitch steps of the wavetable and the pulse table go on. |
| `reset: false` on the pulse table | It goes on through release and restart today, and with `release` and `next_attack`. With `hard_restart` it stands still in the restart and goes on from there at the attack. |
| `alternate` on the pulse table | It goes on with every value, as today. `pulsetable: hard_restart` is refused. |
| Filter, when only the wavetable or the pulse table goes on after the release | The filter does what it does today. Only `filtertable` changes who drives it. |
| Next attack, also of another instrument | Both tables of the old note end. Those of the new note start, or go on with `reset: false` and `continue: true` as today. `pulsetable: continue` keeps the pulse table ([0011](0011-pause-of-a-pulse-table.md)). |
| Legato note or tie | Nothing changes: the gate does not close. |
| Loop of the song, and no further note | The tables go on, also through the loop, until the voice has an attack. |

The prototype differs in two rows: it keeps the filter when only the other tables go on, and it does not hold the control register for `hard_restart.wave` and `hard_restart.test` of the next note. The product has to do what the table says.

## Default

`tables_end: release`: both tables stop when the gate closes, as today. All 107 committed score files compile to the same SID and PRG bytes with the prototype as without it (13 of the 214 compilations are refused, with the same message).

## Validation

A word, `release`, `hard_restart` or `next_attack`, or a mapping with at least one table. Otherwise: `instruments.lead.tables_end: expected release, hard_restart, next_attack or a mapping of tables`. `filtertable` on an instrument of a voice whose SID has `filter.owner`: `the filter owner already stops its table at the release`. `pulsetable: hard_restart` with `alternate`: `an alternate table does not end`. An instrument that names a table which it does not have gets a lint finding, no error, because `extends` and `with` can add the table. There is no error for a combination with `hard_restart`, because the two fields can belong to different instruments.

## Cost

Measured on one score with three voices:

| | bytes | cycles a call, mean | cycles, longest call |
| --- | --- | --- | --- |
| without | 2,362 | 1,723 | 2,879 |
| `tables_end: next_attack` | +90 | +225 | +197 |

The bytes are the code of `set`, which most converted songs hold already. The cycles come mostly from the tables that now run. Lines: 404 instead of 414 (median of 59 converted songs), because rests replace ties.

The code for `hard_restart` and for the mapping is not built. Estimate: 20 bytes and 15 cycles a call more.

## Decision

A field of the instrument whose value names the event that ends the table. One word serves the wavetable and the pulse table, and a mapping serves players that treat them differently.

- **No change (ties):** exact, but the texts nearly double.
- **A property inside each table:** shared tables would fix it for every instrument, and most instruments need the same word twice. With only one of the two tables going on, 25 (pulse) and 43 (wavetable) of 288 songs pass instead of 120.
- **Inside `hard_restart`:** it belongs to the note that starts, while the tables belong to the note that ends, and it does not cover the release.
- **A setting for the whole song:** shorter by a few words, but a composer then cannot mix both in one song.

Left out: CheeseCutter moves its pulse table, its slides and its vibrato in the second of the two restart calls only. That rule belongs to one player ([ADR-0001](../adr/0001-common-language.md)). The conversion names one wrong call before each note.
