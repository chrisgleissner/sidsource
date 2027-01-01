# 0008. A pulse width or a cutoff can depend on the pitch of the note

Date: 2027-01-01

Status: Proposed

Decision record: [ADR-0026](../adr/0026-key-tracking.md)

**Not part of 1.9.** SIDSource 1.8 can say it exactly with an instrument for each pitch. By estimate the field saves 4 to 7 % of the lines in the median of the SID-Wizard songs that use it. That is below the limit of 10 % in [ADR-0030](../adr/0030-readable-text-can-justify-an-extension.md). The draft stays for a later version. What the review found is corrected below.

How the gain was estimated: 60 of 117 decoded songs play a note with key tracking, 49 for the pulse width and 38 for the cutoff. With a copy for each pitch they go from 11 instruments to 28 in the median and to 149 at most; the program takes 481. In 57 songs whose text could be read, the copies add 24 lines in the median and the curves 3. The texts have 562 lines in the layout of today and about 283 in the layout of the new writer, so the gain is 4.4 or 7.3 %; 5 or 19 songs save 10 % or more. The notes that name a copy are counted with 7 characters each. A direct measurement needs an importer that writes both forms.

## Need

Synthesizers open the filter for high notes and close it for low ones. This is called keyboard tracking or key tracking. SIDSource gives every note of an instrument the same cutoff and the same width.

## Songs

63 of 117 decoded SID-Wizard songs of HVSC have an instrument with key tracking: 54 for the pulse width, 41 for the cutoff. 60 of them play a note with it (49 and 38). Of 41 songs in the SID-Wizard package it is 20. In 26 songs the value of the filter and in 21 songs that of the pulse width differs between the rows of one table. SID-Wizard has 1,193 files in HVSC.

The earlier figure "22 of 42" comes from another count of the package. The 63 count all instruments in the file, also those that no note uses.

One tracker of those examined has the field. The idea is a general one of synthesizers, so [ADR-0001](../adr/0001-common-language.md) does not exclude it.

## What was tried

- An importer can write an instrument for each pitch, with other values in its tables. A song has up to 481 combinations of instruments in 1.8. A melody of 20 pitches needs 20 copies, and a transposed pattern needs its own.
- `with` on each note carries the same values into the patterns, one entry for each note.
- SIDSource 1.8 refuses `key_track` (`unknown field`).

## Scenarios

```gherkin
Scenario: a cutoff that follows the note
  # worked out by hand: one semitone is 240 / 24 = 10 units
  Given filtertable [{ cutoff: 400, key_track: { C3: 0, C5: 240 } }]
  Then the cutoff is 400 for C2 and C3, 440 for E3, 520 for C4, and 640 for C5 and C6

Scenario: a step at one pitch
  Given pulsetable [{ set: 1000, key_track: { B3: 0, C4: 256 } }]
  Then the width is 1000 for B3 and 1256 for C4

Scenario: the offset does not change the table
  Given filtertable [{ cutoff: 400, key_track: { C4: 50 } }, { add: 8, frames: 2 }]
  Then the cutoff of a C4 is 450, 458, 466 and 466

Scenario: a legato note
  Given the instrument of the first scenario
  When C3 is followed by a legato C4
  Then the cutoff is 520 from the first call of the C4
```

## Text

```yaml
instruments:
  bass:
    waveform: saw
    filtertable: [{ cutoff: 300, resonance: 9, key_track: { C2: 0, C5: 360 } }, { add: 10, frames: 40 }]
```

## Meaning

- **The curve.** `key_track` maps 1 to 48 notes to offsets in the unit of the table: cutoff -2047..2047, pulse width -4095..4095. Between two notes the offset is linear in semitones and rounded to the nearest whole unit, a half upwards. Below the first and above the last note it stays.
- **Where it counts.** In step 6 of the [order of a call](0003-sidsource-1.9.md#the-order-of-a-call). The offset is added to the value of the table, and the table goes on from its own value. With `wrap: true` this sum wraps. Then `filter_mod` and the section offset are added, and the result is limited once. Table 2000, offset +200 and section -300 give 1900. Table 2040 with `wrap`, offset +20 and section -30 give 0, because 2060 wraps to 12.
- **How long.** It carries forward to the steps behind it, as `resonance` does, until a step names another curve. A curve of one point with 0 ends it. A table starts without one; with `continue: true` too.
- **Which note.** The note that started the table, as it is written, with all transpositions, before `bend`, `arp` and the other fields expand it. A legato note changes it from its first call. While a new table of the voice is pending, the old one keeps its note. `cents`, detune, vibrato, slides and the pitch of wavetable steps do not count. A kit note is C3.
- **Loops.** A loop back to a step before the first `key_track` keeps the curve, as `resonance` is kept.
- **`set.cutoff` and `set.pulse_width`** set the value of the table, and the offset of the running table stays added.
- **A curve used in several tables** is stored once.

## Default

Absent: no offset. Existing scores keep their bytes.

## Validation

- Notes as elsewhere, C0..B7. Two names of one pitch: `C#3 and Db3 are the same note`.
- An empty mapping: `key_track needs at least one note`.
- Not in the steps of `alternate`, and not in a jump step.

## Cost

Estimates, not measured: 50 bytes of code, one or two bytes for each semitone between the first and the last point of a curve, one byte for each table step, 25 cycles a call for each table that runs.

## Decision

Points of a curve, as samplers and FM synthesizers use them.

- **Units for each semitone (`key_track: 10`):** shorter. SID-Wizard's curve follows the frequency and not the semitone, in steps of 256 units of the pulse width, so a straight line misses it by more than the tolerance of 8 units.
- **An offset proportional to the frequency:** right for that tracker before rounding, and wrong after it.
- **A field of the instrument:** could not differ between the steps.
- **A table of its own kind:** more to learn than a field of a step.
