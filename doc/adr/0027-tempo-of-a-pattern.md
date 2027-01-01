# 0027. A pattern can have a tempo of its own

Date: 2027-01-01

Topic: Language

Status: Proposed

## Context

A song with order lists has one tempo for each voice. Trackers change the length of the rows in the song: 84 of 288 GoatTracker songs of a model do so. Their texts have a length on each entry; the median of such texts is 1,195 lines, against 476.

## Decision

- A pattern that `tracks` play takes `tempo`, with what the tempo of a track takes.
- It holds for the voice that plays the pattern, and its rows begin with the pattern.
- In a section it is an error: the section has a tempo.

## Consequences

- The rows of `pitch_moves` are right in these songs ([ADR-0020](0020-pitch-rests-on-the-row.md)).
- A tempo change has to stand in the patterns of all voices, and long patterns have to be divided there.
- The player does not change.

**Not met yet:** there is no prototype. How many songs need more than 16 row lengths in a pattern is not known.

## How it is checked

The scenarios of the spec, the compiled bytes of all committed scores, and the match and length of the 84 songs with and without the field.

## Links

[Spec 0009](../specs/0009-tempo-of-a-pattern.md), [ADR-0004](0004-readable-text.md), [ADR-0005](0005-language-extensions.md)
