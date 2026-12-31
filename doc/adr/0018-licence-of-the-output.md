# 0018. Composers own what they compile

Date: 2026-12-31

Topic: Project

Status: Proposed

## Context

The compiled file contains a player that comes from GPL code. Without an exception, composers and game developers could not choose the terms of their own work.

## Decision

- The code is under GPL-2.0-or-later. The assembler package `6502-toolkit` is under MIT.
- The SIDSource Player Exception allows a work with the generated player to be distributed under any terms.
- The exception does not cover a music compiler, player generator or tracker that uses the player as its own.

## Consequences

- Player code taken from others has to be compatible with this exception, because it ends up in the user's file.
- An exported tracker file must not add conditions of its own to the user's song without a message.

## How it is checked

The licence of a dependency or of copied code is checked in the review and listed in the licensing notes.

## Links

[Licensing notes](../../sidsource/doc/licensing.md), [ADR-0017](0017-third-party-material.md)
