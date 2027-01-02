# 0008. A pulse width or a cutoff can depend on the pitch of the note

Date: 2027-01-01

Status: Rejected. An instrument for each pitch says it, and no original song was compared

Decision record: [ADR-0028](../adr/0028-key-tracking.md).

**Not part of 1.9.** The field was looked at and left out.

## Need

Synthesizers open the filter for high notes and close it for low ones. This is called keyboard tracking or key tracking. SIDSource gives every note of an instrument the same cutoff and the same width.

## Songs

63 of 117 decoded SID-Wizard songs of HVSC have an instrument with key tracking: 54 for the pulse width, 41 for the cutoff. 60 of them play a note with it. In 26 songs the value of the filter and in 21 songs that of the pulse width differs between the rows of one table. One tracker of those examined has the field. The idea is a general one of synthesizers, so [ADR-0001](../adr/0001-common-language.md) does not exclude it.

## What was tried

**The text of 1.8** is an instrument for each pitch that a melody uses. 34 converted songs that have key tracking were written in both ways, with the same writer and a straight curve of 8 units a semitone in place of the curves of the songs. In ten songs both texts play the same registers for 1,500 calls:

| Instruments for the pitches | 1.8: lines, characters | 1.9: lines, characters |
| --- | --- | --- |
| 18 | 229, 21,246 | 176, 16,148 |
| 12 | 141, 12,232 | 113, 9,227 |
| 9 | 284, 27,513 | 261, 25,522 |
| 8 | 291, 29,327 | 269, 27,717 |
| 5 | 231, 22,958 | 210, 20,762 |
| 19 | 251, 21,978 | 209, 18,187 |
| 2 | 248, 21,839 | 241, 21,427 |
| 27 | 272, 24,007 | 239, 19,546 |
| 4 | 59, 4,719 | 46, 3,315 |
| 1 | 185, 17,588 | 184, 17,314 |

The longest line is 120 in all. The median saving is about 11 % of the lines and 13 % of the characters. In the other 24 songs the two texts differ or one did not play; a cause is legato notes, which an instrument for each pitch does not follow. A melody in 1.8 also names an instrument at each note, and a transposed pattern needs its own.

## Scenarios

Of the field that was proposed. 1.9 does not have it.

```gherkin
Scenario: a cutoff that follows the note
  Given filtertable: [{ cutoff: 400, key_track: { C3: 0, C5: 240 } }, { add: 8, frames: 2 }]
  Then the first cutoff is 400 for C2 and C3, 440 for E3, 520 for C4, and 640 for C5 and C6
  And each of the next two calls adds 8

Scenario: a legato note
  Given the same step alone, and C3 followed by a legato C4
  Then the cutoff changes from 400 to 520 with the legato note

Scenario: a pulse width
  Given pulsetable: [{ set: 1000, key_track: { B3: 0, C4: 256 } }]
  Then the width is 1000 for B3 and 1256 for C4
```

## Text

```yaml
filtertable: [{ cutoff: 400, key_track: { C3: 0, C5: 240 } }, { add: 8, frames: 30 }]
```

## Default

Absent: the value is the same for every note, as today.

## Validation

- Notes as elsewhere, C0..B7, offsets -2047..2047 for the cutoff and -4095..4095 for the width. Two names of one pitch: `C#3 and Db3 are the same note`. An empty mapping: `key_track needs at least one note`.
- Only beside `cutoff` or `set`, not in the steps of `alternate` and not in a jump step.

## Cost

Estimates: 50 bytes, one or two bytes for each semitone between the first and the last point of a curve, and 25 cycles a call for each table that runs. There is no prototype, and the curves of SID-Wizard were not compared in a played song.

## Decision

Not accepted for 1.9.

- **No original was compared.** The ten songs play equal registers in both texts, but with a straight curve in place of the curves of the songs. SID-Wizard's curve follows the frequency in steps, and it is not shown that points joined by lines give its registers.
- **It needs more rules than it saves.** The offset has to be defined for a bend, for a `set` of the cutoff or of the width, for a table that goes on from the present filter, and for a pulse table that goes on in another instrument. Two readings of each were possible in the earlier version.
- **One tracker** of those examined has it.

What would change this: songs of SID-Wizard whose text with the field plays the pulse width and the cutoff of the original, and whose text without it does not, or is clearly longer.

Forms that were considered:

- **Units for each semitone (`key_track: 10`):** SID-Wizard's curve misses a straight line by more than the tolerance of 8 units.
- **An offset proportional to the frequency:** right for that tracker before rounding, and wrong after it.
- **A field of the instrument:** could not differ between the steps.
