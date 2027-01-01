# 0028. A pulse width or a cutoff can follow the pitch of the note

Date: 2027-01-01

Topic: Language

Status: Proposed

## Context

Synthesizers open the filter for high notes. 60 of 117 decoded SID-Wizard songs play a note with such a key tracking. SIDSource 1.8 says it with an instrument for each pitch.

## Decision

- A pulse step beside `set` and a filter step beside `cutoff` take `key_track`, a mapping of notes to offsets. Between its points the offset is linear in semitones.
- It follows the written note, also a legato note.
- The reason is the readable text. In ten songs whose two texts sound the same, the field saves 11 % of the lines and 13 % of the characters in the median.

## Consequences

- A melody does not name an instrument at each note, and a pattern can be transposed.
- One of the trackers examined has the field. It is a general idea of synthesizers.

**Not met yet:** there is no prototype, so the gain in the product is not measured.

## How it is checked

The scenarios of the spec, and the filter and pulse registers of the songs against their original player.

## Links

[Spec 0008](../specs/0008-key-tracking.md), [spec 0003](../specs/0003-sidsource-1.9.md), [ADR-0001](0001-common-language.md), [ADR-0004](0004-readable-text.md), [ADR-0022](0022-reasons-for-an-extension.md)
