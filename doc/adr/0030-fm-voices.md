# 0030. A score can play the FM chip of a sound expander

Date: 2027-01-01

Topic: Language

Status: Proposed

**Not part of 1.9.** The record is a draft for a later version, and its spec lists the open points.

## Context

17 of 61,722 files of HVSC use the FM chip of a sound expander, 14 of them with notes. SIDSource plays their FM part and cannot write it. No existing construct reaches the chip, so every conversion loses it.

## Decision

- A score can have the block `fm` with the chip and its instruments, and voices `f1` to `f9`.
- Envelopes and levels have the directions of the SID: a larger attack is slower, a larger level is louder.
- It belongs to the version after 1.9, by decision of the maintainer on 2027-01-01, and begins with a trace of FM writes in the emulator.
- Samples on the chip, its rhythm mode and changes of operators in a held note are left out.

## Consequences

- The work is about as much as all other parts of 1.9 together, for 17 files.
- No exporter for another tracker can take the part. Each names it as lost.
- Up to 4 of the 14 files with notes will not match in every register.

**Not met yet:** there is no prototype, and no test of the emulator for the chip.

## How it is checked

The scenarios of the spec, the register writes of the 14 files against a prototype, and a comparison with VICE or hardware. Scores without FM keep their bytes.

## Links

[Spec 0010](../specs/0010-fm-voices.md), [ADR-0022](0022-reasons-for-an-extension.md), [ADR-0010](0010-generated-player.md)
