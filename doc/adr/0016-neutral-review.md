# 0016. A neutral reviewer checks fidelity and language changes

Date: 2026-12-31

Topic: Project

Status: Accepted

## Context

The author of a converter knows its test songs and can reach a figure in ways that do not help the user: a bypass, a special case, an unreadable text, a loosened measure.

## Decision

- A reviewer who did not write the change checks every change to the language, an importer, an exporter, the reconstruction or the player's sound before it is merged.
- The reviewer checks it against these records, measures it on real songs that the author does not know, and can block it.
- The author does not change the reviewer's measure or songs. The maintainer decides in a dispute.

## Consequences

A result is published only after this review. The review names what was not checked.

## How it is checked

The pull request links or contains the reviewer's verdict with the checked commit.

## Links

[ADR-0003](0003-fidelity.md), [ADR-0004](0004-readable-text.md)
