# 0010. A score can play the FM chip of a sound expander

Date: 2027-01-01

Status: Proposed

Decision record: [ADR-0028](../adr/0028-fm-voices.md)

**Not part of 1.9.** The maintainer decided on 2027-01-01 that FM comes in the version after 1.9. The draft is not complete. Open points of the review:

- **Unit of pitch changes.** F-number units change their size with the block. From block 4, F 1000, two slides of +40 end at different pitches, depending on when the block changes. A fixed unit, its rounding and the block for vibrato and bend have to be defined, and an error for pitches out of range.
- **Level.** The rounding of `vol` × `level` / 15, and whether `vol` replaces the `level` of the carrier.
- **Retrigger.** The order of key off and key on in a call belongs to the meaning, not only the last value.
- **File formats.** Which version of the SID header carries the FM flag, and what older formats do. What MIDI and MusicXML lose (operators, envelope) has to be named as a loss.
- **Game build.** The ports, and the writes at reset and stop, belong to the contract.
- **Cost.** Nine new notes need about 5,400 cycles; a call at speed 4 has 4,914.
- **Not covered:** samples (3 files), rhythm mode (1 file with hits), changes of operators in a note (3 files).

## Need

The SFX Sound Expander and compatible cartridges add an FM chip (YM3526, or YM3812 as a replacement) at `$DF40`. SIDSource plays and lists the FM part of a SID file. The language addresses SID voices only, so every conversion loses this part.

## Songs

17 of 61,722 files of HVSC #86, each examined for 30 s.

| Use | Files of 17 |
| --- | --- |
| Notes, on 3 to 9 channels with 4 to 28 instruments | 14 |
| Samples, by fast changes of the frequency | 3 |
| Level changed in a held note | 5 |
| Pitch changed in a held note, without the sample files | 4 |
| Other operator registers changed in a held note | 3 |
| Waveforms that only the YM3812 has | 5 |
| Rhythm mode switched on; drum hits | 2; 1 |

This is weak demand beside the parts of 1.9. No tracker file that SIDSource reads holds FM for these songs.

## What was tried

No existing construct reaches the chip. `player.init` and `global_table` write SID registers only. The part cannot be written in any other way.

## Scenarios

None of them has a prototype.

```gherkin
Scenario: a note reaches the chip
  # worked out by hand: A4 is 440 Hz; F-number = 440 x 2^(20-4) x 72 / 3579545 = 580.02
  Given an FM voice f1 that plays A4
  Then register $A0 gets $44 and register $B0 gets $32: key on, block 4, F-number 580

Scenario: the envelope has the direction of the SID
  Given a carrier with adsr [0, 4, 12, 7]
  Then the register of attack and decay gets $FB, and that of sustain and release $38

Scenario: a score without FM
  Given any score of the test suite
  Then the compiled bytes are those of today
```

## Text

```yaml
sidsource: 1.9
title: Brass over a SID bass
tempo: { frames: [6] }
fm:
  chip: ym3812
  instruments:
    brass:
      feedback: 5
      modulator: { multiple: 1, level: 40, adsr: [3, 9, 11, 9], sustained: true }
      carrier: { multiple: 1, level: 60, adsr: [2, 9, 13, 8], sustained: true, vibrato: true }
instruments:
  bass: { waveform: saw, adsr: [0, 7, 9, 2] }
voices:
  - { id: 1, instrument: bass, patterns: { a: { length: 0.5, groove: "C2 C3 G1 G2" } } }
  - { id: f1, instrument: "fm:brass", patterns: { a: { length: 1, groove: ["E4", { note: G4, vol: 40 }] } } }
timeline: [{ bars: 1, layers: { v1: a, f1: a } }]
```

## Meaning

**The chip.** `fm.chip` is `ym3526` or `ym3812`. `fm.tremolo` is `1dB` (default) or `4.8dB`, `fm.vibrato` is `7c` (default) or `14c`: the depth of the two modulators of the chip, for all its voices. There is one FM chip at `$DF40`.

**Voices** are `f1` to `f9`, as digi voices are `d1` and sampler voices `u1`. They have patterns, order lists, layers and tempo like SID voices.

**Instruments** stand in `fm.instruments` and are named `fm:<name>`, as sampler instruments stand in `sampler.instruments` and are named `sample:<name>`.

| Field | Range | Default | Meaning |
| --- | --- | --- | --- |
| `connection` | `fm`, `additive` | `fm` | The modulator changes the phase of the carrier, or both are heard side by side. |
| `feedback` | 0..7 | 0 | Of the modulator on itself. |
| `modulator`, `carrier` | operator | required | |
| operator `multiple` | 0.5, 1..10, 12, 15 | 1 | Factor of the frequency. |
| operator `level` | 0..63 | 63 | 63 is the loudest. Steps of 0.75 dB. |
| operator `adsr` | four values 0..15 | required | Directions as for the SID: attack 0 is the fastest, sustain 15 the loudest, a larger number is a longer time. The register values are 15 minus these. |
| operator `waveform` | `sine`, `half`, `absolute`, `quarter` | `sine` | The others need `ym3812`. |
| operator `sustained` | boolean | false | The note stays at the sustain level until its release. |
| operator `tremolo`, `vibrato` | boolean | false | |
| operator `key_level` | 0, 1.5, 3, 6 dB for each octave | 0 | Higher notes are quieter. |
| operator `key_rate` | boolean | false | Higher notes have shorter envelopes. |
| `gate_off`, `detune`, `vibrato`, `slide`, `portamento`, `legato` | as for SID instruments | | `depth_reg` and `add` count units of the F-number. |

**Notes** take `len`, `level`, `vol`, `cents`, `late`, `legato`, `portamento`, `bend`, `vibrato` and `gate_off`. `vol` 0..63 is the level of the carrier, and of both operators with `additive`; on a tie it changes a held note. `vol: { from, to }` moves it over the note, as for sampler voices. `level` 1..15 multiplies `vol` by level / 15.

**Pitch.** The block is the lowest one in which the F-number is at most 1023. It changes only at the start of a note and when a slide leaves the range.

**Order.** In each call the FM voices write after the SIDs, `f1` to `f9`: key off, operators, pitch, key on. A note has no hard restart. An attack needs key off and key on in one call.

Not available for FM voices, each with an error that names the field: wavetable, pulse and filter tables, `set`, `ring`, `sync`, `hard_restart`, `echo`, `unison`, `follow`, `center`, `hit`, chords with `arp`.

## Default

Without `fm` nothing changes, and no byte of player code is added.

## Validation

- A waveform other than `sine` with `ym3526`: `waveform half needs chip: ym3812`.
- `f10`: `the chip has 9 voices, f1 to f9`. An FM voice without `fm`: `$.fm is missing`.
- An address `$DF40` in `sids`, or the sampler at `$DF20` to `$DFFF`, together with `fm`: `uses the same addresses as the FM chip`.
- A SID file gets the FM flag of its header. A game build and a PRG do not test whether the chip is there; the SID voices play without it.

## Cost

Estimates, not measured, for nine voices:

- **Player:** 700 to 1,000 bytes, and 24 bytes for each semitone table and instrument together. Each write needs 12 chip cycles after the address and 84 after the data, about 3 and 23 C64 cycles. A new note writes up to 14 registers, about 600 cycles. Nine new notes in one call need about 5,400 of 19,656 cycles. At `speed: 2` this is more than half of a call.
- **Emulator:** the WebAssembly binding has no trace of FM writes. Tests need one. Reconstruction has a second way with a copy of the header, which does not cover timers.
- **Exporters:** every format except SID, PRG, MIDI and MusicXML reports the part as lost. Furnace has the chip, its exporter does not.
- **Tools:** lint, render, live, compare, text writer and reader, retarget.

About as much work as all other parts of 1.9 together.

## Decision

An FM chip beside the SIDs, built like the sampler: a block of its own, voices with a letter, instruments with a prefix.

- **FM fields in `instruments`:** most SID fields would be errors there.
- **The register directions of the chip for `adsr` and `level`:** one word would then have two directions in one language.
- **Later than the rest:** yes. It needs its own step behind all others, because it shares no code with them, serves 17 files and cannot be tested before the emulator has a trace.

Left out: samples (3 files), rhythm mode (1 file with drum hits), changes of other operator registers in a note (3 files). Up to 4 of the 14 files with notes would not match in every register. The same construct can take a table for the operators later.
