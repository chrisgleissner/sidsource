# 0006. Filter and volume can change on every entry, and every entry can start early or late

Date: 2027-01-01

Status: Proposed

Decision record: [ADR-0024](../adr/0024-changes-on-every-entry.md)

## Need

The filter and the volume belong to the SID. A tracker can change them in any row of any voice, also beside a new note, in a rest and before the first note. SIDSource accepts the change on a tie and on a legato note only.

A tracker also closes the gate some calls before the row of a rest. `gate_off` says this for the note before, but not when that note is in another pattern.

## Songs

| Need | Songs |
| --- | --- |
| Filter change on a new note | 55 of 323 decoded GoatTracker tunes |
| Volume change on a new note | 33 of 323 |
| Either before the first note of a voice | 36 of 323; 27 of 240 converted songs |
| A rest that starts before its row, in the first row of a pattern | 80 of 240 |

SID-Wizard (volume in the order list, main volume and filter beside a note) and SID Factory II (main volume, filter program) have the same commands.

## What was tried

SIDSource 1.8 refuses each of these texts.

- `with: { filtertable: ... }` covers a filter change on a new note, but not one that an own table of the note should go on from. It cannot change the volume.
- Splitting the note, a first call and a tie with `set`, puts the change one call late and breaks the pattern into single entries.
- A rest that begins early can be written as `gate_off` or a shorter length in the pattern before. That pattern then needs a copy for each pattern that can follow it.

## Scenarios

All values are worked out by hand. Rows have 6 calls, the speed is 1, and `player.soft_start` is false.

```gherkin
Scenario: a volume change beside a new note
  Given the entries C4 and { note: E4, set: { volume: 9 } }
  Then the low nibble of $D418 is 15 in calls 0 to 5 and 9 from call 6, the call in which the E4 starts

Scenario: a change of the filter that another voice drives
  Given voice 2 with a band-pass table at 456 that adds 8 in each call, and { note: C4, set: { cutoff: 600 } } on voice 1 without a filter table
  Then the cutoff is 608 and 616 from this call, and mode and routing stay

Scenario: a filter change on a rest before the first note
  Given a voice that begins with { note: "-", set: { cutoff: 300, type: lowpass, route: [2] } }
  Then in call 0 the cutoff is 300, $D417 routes channel 2 and the low-pass is on, and no gate opens on this voice

Scenario: the table of the new note goes on from the value of set
  Given an instrument with filtertable [{ add: 10, frames: 30 }]
  When it plays { note: C4, set: { cutoff: 500 } }
  Then the cutoff is 510 in call 0 and 520 in call 1

Scenario: a rest that starts before its pattern
  Given pattern a with one C4 and pattern b that begins with { note: "-", late: -2 }, and play "a b"
  Then the gate is on in calls 0 to 3 and off from call 4
```

## Text

```yaml
groove:
  - { note: "-", set: { volume: 6 } }                  # quiet before the first note
  - { note: C4, set: { volume: 12, cutoff: 600 } }     # a new note, and the filter that runs gets brighter
  - { note: "-", late: -2 }                            # the gate closes two calls before the row
```

## Meaning

**`set` by entry**

| Entry | Fields |
| --- | --- |
| tie, legato note | all, as today |
| new note | `cutoff`, `resonance`, `type`, `route`, `voice3_off`, `volume`, `filtertable` |
| rest | the same |

- **Order and defaults.** [Spec 0003](0003-sidsource-1.9.md#the-order-of-a-call) says when `set` acts, which table it changes, and that fields which it does not name stay. A first step that names `cutoff` has priority over `set` in the same call.
- **How long.** A new value of a filter field stays until a table or another `set` changes it. `volume` stays until something else sets it. Neither ends with the note.
- **Two voices** that set the same field of a SID in one call: the higher voice wins.
- **Ties behind a rest.** With filter and volume fields only, a tie with `set` behind a rest or before the first note is accepted in 1.9 and acts as on a rest. Scores with an older header keep the error of today.

**`late`** is allowed on rests and ties, with the unit and range that notes have: -64..64 player calls. It moves the entry and everything in it, also a `set`. The end of the entry before moves with it. Rows, `row_pause` and the position of later entries do not move. `feel` of a pattern keeps moving notes only.

## Default

Absent: nothing changes. 1.7 and 1.8 refuse these forms, when they read or when they compile a score, and they keep doing so. The rule for fields that `set` does not name depends on the header, see spec 0003.

## Validation

- A voice field on a new note: `set.adsr belongs to the voice; on a new note write it in with`. On a rest: `set.adsr needs a sounding note; write { note: "~", set: { gate: false, ... } } to release and change the note`.
- A tie with `set` behind a rest stays an error for voice fields.
- `late` that moves an entry to or before the start of the entry before it: the message of today, with "entry" for "note". A negative `late` at the start of a song acts in call 0, as for a note today.
- Volume on a SID that plays CIA2 digis, and filter fields beside a `global_table`: as on a tie today.

## Cost

Estimates, not measured: no player code when the score already has a `set`; otherwise the code of `set`, about 90 bytes. Each `set` takes the bytes of a tie with the same `set`. `late` costs nothing.

## Decision

The existing field on all entries, for the values that belong to the SID.

- **Voice fields on a new note too:** `with` says this. Two ways for one thing would need a rule about which wins.
- **A voice for the filter and the volume:** clear for a composer, but it would be a second way beside `set` and the filter table.
- **A negative length or `gate_off` of the next pattern:** describes the same call less directly.
