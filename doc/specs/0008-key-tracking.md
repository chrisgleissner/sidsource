# 0008. A pulse width or a cutoff can depend on the pitch of the note

Date: 2027-01-01

Status: Proposed

Decision record: [ADR-0026](../adr/0026-key-tracking.md)

## Need

Synthesizers open the filter for high notes and close it for low ones. This is called keyboard tracking or key tracking. SIDSource gives every note of an instrument the same cutoff and the same width.

## Songs

63 of 117 decoded SID-Wizard songs of HVSC have an instrument with key tracking: 54 for the pulse width, 41 for the cutoff. Of 41 songs in the SID-Wizard package it is 20. In 26 songs the value of the filter and in 21 songs that of the pulse width differs between the rows of one table. SID-Wizard has 1,193 files in HVSC.

The earlier figure "22 of 42" comes from another count of the package. This count reads the tables of all instruments in the file, also of those that no note uses. So it is an upper limit for the sound.

One tracker of those examined has the field. The idea is a general one of synthesizers, so [ADR-0001](../adr/0001-common-language.md) does not exclude it.

## What was tried

- An importer can write an instrument for each pitch, with other values in its tables. A song has up to 63 instruments and 255 steps for each kind of table. A melody of 20 pitches needs 20 copies, and a transposed pattern needs its own.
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

- **The curve.** `key_track` maps 1 to 32 notes to offsets in the unit of the table: cutoff -2047..2047, pulse width -4095..4095. Between two notes the offset is linear in semitones and rounded to the nearest whole unit, a half upwards. Below the first and above the last note it stays.
- **Where it counts.** The player adds the offset to the value that the table gives. The table goes on from its own value. The sum is limited to the range of the table, or wraps with `wrap: true`. `filter_mod` and the section offset are added after that.
- **How long.** It carries forward to the steps behind it, as `resonance` does, until a step names another curve. A curve of one point with 0 ends it. A table starts without one; with `continue: true` too.
- **Which note.** The played note with all transpositions, of the voice whose table it is. `cents`, detune, vibrato, slides and the pitch of wavetable steps do not count. A legato note and a glide use the new note from its first call. A kit note is C3. `hit` uses the note of the entry.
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
