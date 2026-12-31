# 0010. The compiler generates one player with only the parts a score uses

Date: 2026-12-31

Topic: Player

Status: Proposed

## Context

Memory and time of the C64 are limited. A player with every feature costs each song the memory and cycles of features that it does not use.

## Decision

- The compiler generates the 6502 player together with the song data. The output runs without other files.
- PRG, SID and game builds use the same player code generator.
- A feature adds player code only when a score uses it. A score that does not use it keeps its bytes.
- The compiler checks that every call fits into its time. A score that does not fit is refused, unless it asks for a faster CPU with `cpu: turbo`.

## Consequences

- A language extension states its cost in bytes and cycles.
- Two songs can have different players, so a player is tested through the scores that use its parts.

## How it is checked

Tests compile scores with and without an unused feature and compare the bytes, for example `sidsource14Effects.test.mjs` and `sidsource15Start.test.mjs`.

## Links

[CPU budget](../../sidsource/data/sound/sidsource.md#cpu-budget), [game builds](../../sidsource/doc/game.md), [ADR-0007](0007-existing-scores.md)
