# 0031. A pattern can have a tempo of its own

Date: 2027-01-01

Topic: Language

Status: Rejected. Sections and tracks say it, and the text is not longer

**Not part of 1.9.** The field was looked at and left out.

## Context

Trackers change the length of the rows in the song: 91 of 336 GoatTracker songs do so. A song with order lists has one tempo for each voice. The texts of these songs had a length on each entry.

## Decision

- There is no tempo of a pattern.
- A change that all voices make together is a section with its own tempo. This covers 73 of the 91 songs.
- A voice with rows of its own has `tracks.v2.tempo`.

## Consequences

- The importer has to write sections instead of single lengths.
- At most 18 songs have voices whose rows change apart from each other. They were not examined one by one. If one of them needs more than a track can say, the field can be proposed again with that song.

## How it is checked

The scenarios of the spec were played by the compiler of 1.8 and by the reference.

## Links

[Spec 0009](../specs/0009-tempo-of-a-pattern.md), [spec 0003](../specs/0003-sidsource-1.9.md), [ADR-0022](0022-reasons-for-an-extension.md)
