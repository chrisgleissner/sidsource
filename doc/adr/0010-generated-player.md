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
- The compiler checks the time of the calls. A score whose calls do not fit on average is refused, unless it asks for a faster CPU with `cpu: turbo`. When only single calls are too long, the compiler accepts the score with a warning that these calls start late.

## Consequences

- A language extension states its cost in bytes and cycles.
- Two songs can have different players, so a player is tested through the scores that use its parts.

## How it is checked

`sidSourceExampleHashes.test.mjs` compares the compiled examples with stored hashes, so a new feature that changes scores without it is noticed. Single features have their own tests, for example `sidsource14Effects.test.mjs`.

## Links

[CPU budget](../../sidsource/data/sound/sidsource.md#cpu-budget), [game builds](../../sidsource/doc/game.md), [ADR-0007](0007-existing-scores.md)
