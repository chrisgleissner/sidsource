# 0006. The language has no list of register writes

Date: 2026-12-31

Topic: Language

Status: Proposed

## Context

Many effects of existing tunes could be reproduced by writing down register values for every call. This was considered for volume ramps, pitches, pulse widths and start-up writes, and rejected in each of these cases.

## Decision

- The language has no construct that lists register writes call by call.
- What a tune does to the SID is described by notes, instruments, tables, slides, envelopes and player options.
- Values in register units are allowed inside these constructs when a musical unit is not precise enough, for example a slide or a pulse width.

## Consequences

- A tune whose effect has no musical description needs a general construct under [ADR-0005](0005-language-extensions.md), or the difference is reported.
- Reconstruction has to find the structure behind the writes.

## How it is checked

The reviewer checks every new construct against this record. The length of the converted texts shows a misuse of the existing ones ([ADR-0004](0004-readable-text.md)).

## Links

[Design rationale](../../sidsource/doc/design/language-rationale.md), sections on player options, wavetable step `reg` and pulse tables; [ADR-0004](0004-readable-text.md)
