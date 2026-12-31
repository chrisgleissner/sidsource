# 0013. The same input gives the same output

Date: 2026-12-31

Topic: Tools

Status: Proposed

## Context

Scores are kept in version control and compared. Output that changes without a reason hides real changes and makes evidence impossible to repeat.

## Decision

- The same input, options and release give the same bytes. This holds for compiled files, generated scores, conversions and verification reports.
- Random choices come from a seed that the user can set.
- A report has no time stamp, no duration and no absolute path.

## Consequences

- Work is limited by amounts, such as calls or notes, and not by the time that a machine needs.
- Audio is compared by its samples only where the emulator itself is deterministic.

## How it is checked

Tests run generators, retargeting and reports twice and compare the bytes, for example `composeGenerator.test.mjs` and `verifyProject.test.mjs`.

## Links

[Conversion guarantees](../../sidsource/doc/conversion-guarantees.md) V72, [library](../../sidsource/doc/library.md)
