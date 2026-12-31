# 0004. A person can read and edit every text

Date: 2026-12-31

Topic: Product

Status: Accepted

## Context

Any song can be matched by writing down what the SID receives in every player call. Such a text has tens of thousands of lines. Nobody can read it, change it or learn from it, and it is a recording, not a score.

## Decision

- Every text that SIDSource writes can be read and edited by a person.
- A short song in about 2,000 lines is a sign that the format is used for something it was not made for. It counts as a defect, even when the sound is right.
- Repeated material appears once. A slide, a vibrato, a loop or a table is written as such and not as a list of values for every call.
- Long lines do not make a text shorter.

## Consequences

- The importers and the reconstruction have to find the musical structure of a song.
- A difference between players that would need many lines is solved in the exporter, in the player or by a general setting. If that is not possible, it is reported as a difference.

**Not met yet:** `sidsource reconstruct --audible` writes texts with thousands of lines for most tunes.

## How it is checked

The number of lines, the number of characters and the longest line are reported together with the match. A high match in an unreadable text is a failure.

## Links

[ADR-0001](0001-common-language.md), [ADR-0003](0003-fidelity.md)
