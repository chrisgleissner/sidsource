# 0028. A pulse width or a cutoff does not follow the pitch of the note

Date: 2027-01-01

Topic: Language

Status: Rejected. An instrument for each pitch says it, and no original song was compared

**Not part of 1.9.** The field was looked at and left out.

## Context

Synthesizers open the filter for high notes. 60 of 117 decoded SID-Wizard songs play a note with such a key tracking. SIDSource 1.8 says it with an instrument for each pitch.

## Decision

- SIDSource gets no field for key tracking in 1.9. An instrument for each pitch says it.
- In ten songs whose two texts sound the same, a field saved 11 % of the lines in the median, but with straight curves in place of those of the songs. No song was compared with its original, and [ADR-0003](0003-fidelity.md) asks for this.

## Consequences

- A melody with key tracking names an instrument at each note, and a transposed pattern needs its own.
- The field can be added later without a break.

## How it is checked

The evidence and what is missing are in the spec.

## Links

[Spec 0008](../specs/0008-key-tracking.md), [spec 0003](../specs/0003-sidsource-1.9.md), [ADR-0001](0001-common-language.md), [ADR-0004](0004-readable-text.md), [ADR-0022](0022-reasons-for-an-extension.md)
