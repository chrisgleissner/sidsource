# 0001. The wavetable and the pulse table of a note can go on until the next attack

Date: 2027-01-01

Status: Proposed

Decision record: [ADR-0019](../adr/0019-tables-until-the-next-attack.md)

## Need

When the gate closes, SIDSource stops the wavetable and the pulse table of the note. In the players of GoatTracker 2, SID-Wizard, SID Factory II and CheeseCutter both tables go on after a release, and the wavetable also goes on in a hard restart ([measured](../../sidsource/doc/design/meaning.md)). In GoatTracker the pulse table does so too. A converted arpeggio or pulse sweep therefore stands still for the last one to three calls before each note, and in every release tail.

## Songs

- 220 of 240 GoatTracker songs have a pulse table that still moves in a hard restart, 210 a wavetable.
- An exact model of the GoatTracker player compared 288 songs with themselves (first subtune, 3,000 frames or up to 9,000 calls). When the only difference is that both tables stand in the restart, 43 songs keep 99.5 % by sound and by registers. The other 245 need this change, whatever else is corrected.
- After a release: 86 of 93 songs of four trackers move for more than 0.5 % of the heard calls.

## What was tried

- **Release.** `{ note: "~", set: { gate: false } }` keeps the tables running. It works, and it replaces each rest by an entry of its own.
- **Hard restart.** The restart can be written as a tie: `{ note: "~", len: "1/12", set: { gate: false, adsr: [0, 15, 0, 0] } }` before each note, and `hard_restart: { frames: 0, regate: true }`. On 12 songs, 10 compiled. Their sound match was within 1.5 points of the field in 9 and 3.1 points lower in one. The lines grew by a factor of 1.3 to 3.5, median 1.9 (219 to 583, 655 to 2,020). Nine of the ten got longer by more than half, and the bar structure of the patterns is lost. This breaks [ADR-0004](../adr/0004-readable-text.md).
- **`reset: false`** on a pulse table keeps it running, but also across the attack, and there is no such setting for the wavetable.
- **Importer and exporter** cannot help: the difference is in SIDSource's own player.
- **Changing the player for everybody** would change 23 of 51 examined scores, which [ADR-0007](../adr/0007-existing-scores.md) forbids.

The language can express the songs today. The reason for the field is the length and the structure of the text.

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

Today the same sound needs, for each note, `C3*2/3` and `{ note: "~", len: "1/12", set: { gate: false, adsr: [0, 15, 0, 0] } }`.

## Default

`tables_end: release`: both tables stop when the gate closes, as today. All 107 committed score files compile to the same SID and PRG bytes with the prototype as without it (13 of the 214 compilations are refused, with the same message).

## Validation

A word, `release` or `next_attack`. Otherwise: `instruments.lead.tables_end: expected release or next_attack`. A release then does not hand the filter back to an older note, as with `set: { gate: false }`.

## Cost

Measured on one score with three voices:

| | bytes | cycles a call, mean | cycles, longest call |
| --- | --- | --- | --- |
| without | 2,362 | 1,723 | 2,879 |
| `tables_end: next_attack` | +90 | +225 | +197 |

The bytes are the code of `set`, which most converted songs hold already. The cycles come mostly from the tables that now run. Lines: 404 instead of 414 (median of 59 converted songs), because rests replace ties.

## Decision

A field of the instrument, with one word for the release and the restart together and for both tables.

- **No change (ties):** exact, but the texts nearly double.
- **A property of each table:** the tables of an instrument would need it twice. With only one of the two tables going on, 25 (pulse) and 43 (wavetable) of 288 songs pass instead of 120.
- **Inside `hard_restart`:** it belongs to the note that starts, while the tables belong to the note that ends, and it does not cover the release.
- **A setting for the whole song:** shorter by a few words, but a composer then cannot mix both in one song.

Left out: tables that stop in the restart and go on after a release (SID-Wizard, SID Factory II: the pulse table). They need the rest spelled as today. `hard_restart.wave` together with this field is not defined yet.
