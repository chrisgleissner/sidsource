# 0006. A song is not written as a list of register writes

Date: 2026-12-31

Topic: Language

Status: Proposed

## Context

Many effects of existing tunes could be reproduced by writing down register values for every call. Free lists of this kind were rejected for volume ramps, pitches and pulse widths. Three narrow ones were added, because existing tunes needed them (see Consequences).

## Decision

- The language gets no further construct that lists register writes call by call, and the existing ones are not extended.
- What a tune does to the SID is described by notes, instruments, tables, slides, envelopes and player options.
- Values in register units are allowed inside these constructs when a musical unit is not precise enough, for example a slide or a pulse width.

## Consequences

- A tune whose effect has no musical description needs a general construct under [ADR-0005](0005-language-extensions.md), or the difference is reported.
- Reconstruction has to find the structure behind the writes.

**Existing exceptions.** They stay valid, because existing scores keep their output ([ADR-0007](0007-existing-scores.md)):

- `player.init`: up to 32 register writes, once at the start.
- `player.start`: up to 8 player calls with up to 32 writes each, before the song begins.
- `global_table`: the filter and volume registers `$D415` to `$D418` in up to 8,192 steps. An importer or the reconstruction must not use it to write values down call by call. It is meant for sweeps and loops.

The wavetable step `reg` sets one frequency register value and is not a list of writes.

## How it is checked

The reviewer checks every new construct against this record. The length of the converted texts shows a misuse of the existing ones ([ADR-0004](0004-readable-text.md)).

## Links

[Design rationale](../../sidsource/doc/design/language-rationale.md), sections on player options, wavetable step `reg` and pulse tables; [ADR-0004](0004-readable-text.md)
