# 0008. Every score names its language version

Date: 2026-12-31

Topic: Language

Status: Superseded by 0021

## Context

A score may be compiled years after it was written, with a newer release. Without a version, a reader has to guess which rules apply.

## Decision

- Every score starts with `sidsource: <version>`.
- A minor version only adds fields and values. A change of meaning needs version 2.0.
- A release reads the current language version and may read the one before it. An older score is refused with a message; it is never read with a different meaning.
- Retiring a version is a breaking release of the package. Its notes name the last release that reads the version.

## Consequences

- The compiler does not carry the rules of every old version.
- The owner of an old score has to raise its version or install the named older release.

## How it is checked

`sidSourceExampleHashes.test.mjs` compares the compiled examples with stored hashes. `sidSourceVersion.test.mjs` checks which versions are read.

## Links

[Versions and compatibility](../../sidsource/data/sound/sidsource.md#versions-and-compatibility), [releases](../development.md#releases), [ADR-0007](0007-existing-scores.md)
