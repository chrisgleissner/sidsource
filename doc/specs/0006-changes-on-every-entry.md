# 0006. Filter and volume can change on every entry, and a rest can start early or late

Date: 2027-01-01

Status: Accepted

Decision record: [ADR-0026](../adr/0026-changes-on-every-entry.md). The rules are in [spec 0003](0003-sidsource-1.9.md#set-on-new-notes-and-rests-late-on-rests).

## Need

The filter and the volume belong to the SID. A tracker can change them in any row of any voice, also beside a new note, in a rest and before the first note. SIDSource accepts the change on a tie and on a legato note only.

A tracker also closes the gate some calls before the row of a rest. `gate_off` says this for the note before, but not when that note is in another pattern.

## Songs

| Need | Songs |
| --- | --- |
| Filter change on a new note | 55 of 323 decoded GoatTracker tunes |
| Volume change on a new note | 33 of 323 |
| Either before the first note of a voice | 36 of 323; 27 of 240 converted songs |
| Cutoff, or resonance and routing, changed by a command of a pattern or a wavetable | 33 of 336 (model of the player, 3,000 calls) |
| The same while the table that moves the filter belongs to another voice | 9 of the 33: on a held note in 4, a new note in 2, a rest in 3 |
| A rest that starts before its row, in the first row of a pattern | 80 of 240 |

## What was tried

SIDSource 1.8 refuses each of these texts.

- `with: { filtertable: ... }` covers a filter change on a new note, but not one that an own table of the note should go on from. It cannot change the volume.
- Splitting the note, a first call and a tie with `set`, puts the change one call late and breaks the pattern into single entries.
- A rest that begins early can be written as `gate_off` or a shorter length in the pattern before. That pattern then needs a copy for each pattern that can follow it.

## Scenarios

Rows of 8 calls. Voice 2 plays a band-pass table from 400 that adds 8 in each call, with resonance 3. In call 7 the cutoff is 456.

```gherkin
Scenario: the voice whose table runs
  Given no older filter table in another voice
  When voice 2 itself has a rest or a tie with set: { cutoff: 600 } in call 8
  Then the cutoff from call 8 on is 608, 616, still band-pass, resonance 3

Scenario: a rest that hands the filter back
  Given voice 1 with a high-pass table that began before that of voice 2, and no tables_end
  When voice 2 has a rest with set: { cutoff: 600 } in call 8
  Then its table ends first, and set takes the filter over: the cutoff from call 7 on is 456, 600, 600, without a mode and with no voice in the filter

Scenario: another voice takes the filter over, as in 1.8
  When voice 1 has a note, a rest or a tie with set: { cutoff: 600 } in call 8
  Then the cutoff is 600 and stays there, without a mode, and the table of voice 2 is not heard

Scenario: a complete change before the first note
  Given a rest with set: { cutoff: 300, resonance: 5, type: lowpass, route: [2] } at the start of a song
  Then the cutoff is 300, low-pass, resonance 5, with voice 2, until a filter table starts

Scenario: a note with a table of its own
  Given a note with filtertable: [{ cutoff: 400, resonance: 3 }, { add: 8, frames: 9 }] and set: { cutoff: 600, resonance: 9, route: [1, 2] }
  Then the cutoff is 400, 408, the resonance is 3, and voices 1 and 2 are in the filter, because the first step comes after set
  And with the steps [{ add: 10, frames: 30 }] and set: { cutoff: 500 } the cutoff is 510, 520

Scenario: the volume beside a note
  When a note has set: { volume: 9 } in call 8
  Then the volume is 15 in call 7 and 9 in call 8

Scenario: a rest that begins early
  When a rest has late: -2 in call 8 and the next note no hard restart
  Then the gate closes in call 6

Scenario: a rest that would pass the next note
  Given a note, a rest with late: 9 in call 8, and a note in call 16
  Then the score is refused with "late moves an entry to or past the start of the one beside it"
```

## Text

```yaml
groove:
  - { note: A3, set: { cutoff: 500, resonance: 6, type: lowpass, route: [1], volume: 10 } }
  - { note: "-", late: -2 }
```

## Default

Absent: nothing changes. `set` on ties and legato notes stays as it is.

## Validation

- A voice field on a new note: `set.adsr belongs to the voice; on a new note write it in with`. On a rest: `set.adsr needs a sounding note`.
- A filter value of a `set` that the first step of the note's own table replaces gets a lint finding.
- `late` on a tie is refused, as in 1.8. A negative `late` at the start of a song acts in call 0.
- Volume on a SID that plays CIA2 digis, and filter fields beside a `global_table`: as on a tie today.

## Cost

Estimates: no player code when the score already has a `set`; otherwise about 90 bytes. `late` costs nothing. There is no prototype.

## Decision

The existing field, with its existing meaning, on the entries that refuse it today, for the values that belong to the SID.

- **`set: { filter: {...} }` that changes the filter that sounds, whoever drives it**, as in an earlier version of this spec: a second spelling beside an old form, which [ADR-0021](../adr/0021-changes-before-version-1.md) excludes. 9 of 336 songs change the filter in a voice that does not drive it. The `set` in the voice whose table runs changes the same table: on a tie, as in 1.8, and since 1.9 on a rest and on a new note. It holds under two conditions: after the release and the new note of its entry the voice still has this table, so on a rest no older table may take the filter back, or `tables_end` keeps it; and a new note without a filter table needs a `route` in the running one. In the model, the voice of the table holds a note at all these commands in one of the nine songs, holds or is released in two, is released in one, and attacks in the same call in five. No pair of texts was played for the nine, so they are not shown to be equal. The cost is that the change stands in another voice than in the tracker, and a held note there gets a tie.
- **The flat fields with that meaning:** it would change valid scores: 1 committed score and 67 of 322 converted texts have flat filter fields in `set`. It is in the [list for a later major version](0003-sidsource-1.9.md#breaking-changes-for-a-later-major-version).
- **`late` on ties:** no song of the sample was found that needs it. A tie of a shorter length says it.
- **Voice fields on a new note too:** `with` says this.
- **A voice for the filter and the volume:** a second way beside `set` and the filter table.
