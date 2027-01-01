# 0006. Filter and volume can change on every entry, and every entry can start early or late

Date: 2027-01-01

Status: Proposed

Decision record: [ADR-0026](../adr/0026-changes-on-every-entry.md). The rules are in [spec 0003](0003-sidsource-1.9.md#set-and-late-on-every-entry).

## Need

The filter and the volume belong to the SID. A tracker can change them in any row of any voice, also beside a new note, in a rest and before the first note. SIDSource accepts the change on a tie and on a legato note only. There it also takes the filter away from the voice that drives it: `set: { cutoff: 600 }` sets the values that it does not name to cutoff 1024, resonance 8, no mode and no voice.

A tracker also closes the gate some calls before the row of a rest. `gate_off` says this for the note before, but not when that note is in another pattern.

## Songs

| Need | Songs |
| --- | --- |
| Filter change on a new note | 55 of 323 decoded GoatTracker tunes |
| Volume change on a new note | 33 of 323 |
| Either before the first note of a voice | 36 of 323; 27 of 240 converted songs |
| A rest that starts before its row, in the first row of a pattern | 80 of 240 |

## What was tried

SIDSource 1.8 refuses each of these texts.

- `with: { filtertable: ... }` covers a filter change on a new note, but not one that an own table of the note should go on from. It cannot change the volume.
- Splitting the note, a first call and a tie with `set`, puts the change one call late and breaks the pattern into single entries.
- A rest that begins early can be written as `gate_off` or a shorter length in the pattern before. That pattern then needs a copy for each pattern that can follow it.

## Scenarios

Rows of 8 calls. Voice 2 plays a band-pass table from 400 that adds 8 in each call, with resonance 3. In call 7 the cutoff is 456.

```gherkin
Scenario: a change of the filter that sounds
  When voice 1 starts a note without a filter table, or a rest, with set: { filter: { cutoff: 600 } } in call 8
  Then the cutoff from call 8 on is 608, 616, still band-pass, resonance 3 and voice 2

Scenario: only the resonance
  When voice 1 has set: { filter: { resonance: 9 } } in call 8
  Then the sweep goes on with 464, 472, and the resonance is 9

Scenario: the form of 1.8 keeps its meaning
  When voice 1 has a tie with set: { cutoff: 600 } in a score with sidsource: 1.9
  Then the cutoff is 600 and stays there, without a mode, as today

Scenario: no table runs
  Given a rest with set: { filter: { cutoff: 300, route: [2] } } at the start of a song
  Then the cutoff is 300, low-pass, resonance 8, with voice 2, until a filter table starts

Scenario: the volume beside a note
  When a note has set: { volume: 9 } in call 8
  Then the volume is 15 in call 7 and 9 in call 8

Scenario: a rest that begins early
  When a rest has late: -2 in call 8 and the next note no hard restart
  Then the gate closes in call 6
```

## Text

```yaml
groove:
  - { note: A3, set: { filter: { cutoff: 500, resonance: 6 }, volume: 10 } }
  - { note: "-", late: -2 }
```

## Default

Absent: nothing changes. `set` with flat filter fields keeps its 1.8 meaning on ties and legato notes.

## Validation

- A flat filter field on a note or a rest: `write set: { filter: { ... } }`.
- A voice field on a new note: `set.adsr belongs to the voice; on a new note write it in with`. On a rest: `set.adsr needs a sounding note`.
- `set.filter` needs at least one of `cutoff`, `resonance`, `type`, `route`, `voice3_off`.
- `late` that moves an entry to or before the start of the entry before it: the message of today. A negative `late` at the start of a song acts in call 0.
- Volume on a SID that plays CIA2 digis, and filter fields beside a `global_table`: as on a tie today.

## Cost

Estimates: no player code when the score already has a `set`; otherwise about 90 bytes. `late` costs nothing. There is no prototype.

## Decision

The existing field on all entries, for the values that belong to the SID, and a mapping `filter` for a change that leaves the rest alone.

- **The flat fields with the new meaning:** shorter by one word. It would change valid scores: 1 committed score and 67 of 322 converted texts have flat filter fields in `set`, and among the forms that would sound different is a complete one that names every field. It is in the list for a later major version.
- **The flat fields on notes and rests with the old meaning:** the song needs the new one there, and one form would have two meanings.
- **Voice fields on a new note too:** `with` says this.
- **A voice for the filter and the volume:** a second way beside `set` and the filter table.
