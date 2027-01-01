# 0026. A pulse width or a cutoff can depend on the pitch of the note

Date: 2027-01-01

Topic: Language

Status: Proposed

## Context

Key tracking lets the filter open for high notes. 63 of 117 decoded SID-Wizard songs have an instrument with it. SIDSource can copy an instrument for each pitch, which makes long texts and reaches the limit of 63 instruments.

## Decision

- A step of a pulse or filter table takes `key_track`: notes and offsets, linear between them.
- The offset is added to the output and does not change the table.
- It follows the written note with its transposition, and not vibrato, slides or wavetable steps.

## Consequences

- A composer writes two points. A converted song can need up to 32, because the tracker rounds its curve in steps.
- One tracker of those examined has it. The idea is a general one of synthesizers, so [ADR-0001](0001-common-language.md) does not exclude it.

**Not met yet:** there is no prototype. The number of songs counts instruments, also unused ones.

## How it is checked

The scenarios of the spec, the compiled bytes of all committed scores, and the match and length of SID-Wizard songs with and without the field.

## Links

[Spec 0008](../specs/0008-key-tracking.md), [ADR-0004](0004-readable-text.md), [ADR-0005](0005-language-extensions.md)
