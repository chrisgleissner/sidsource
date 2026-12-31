# 0017. No third-party music or player is shipped without permission

Date: 2026-12-31

Topic: Project

Status: Proposed

## Context

The work needs real tunes, trackers and their players. Most of them belong to others.

## Decision

- The repository and the packages contain no tunes of others without permission. Analysis results do not name the tunes.
- Trackers, players and test tunes are fetched when needed and pinned by SHA-256, or the user supplies them.
- Code of others is used only when its licence allows it. An independent implementation is written from behaviour and documentation.
- A preservation bundle contains the original file only when the user states that redistribution is permitted.

## Consequences

- Tests with original players are skipped, with a message, when the tools are missing. One CI job runs them.
- Results from private tunes cannot be repeated from the repository alone. The method is documented instead.

**Not met yet:** some documents, help texts, tests and files in `data/reconstruct` name analysed tunes.

## How it is checked

`differential.lock.json` pins each source with its licence. The reviewer checks new fixtures and documents.

## Links

[Differential tests](../development.md#differential-tests), [preservation](../../sidsource/doc/preservation.md), [HVSC](../../sidsource/doc/hvsc.md)
