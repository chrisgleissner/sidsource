# 0007. Existing scores keep their output

Date: 2026-12-31

Topic: Language

Status: Superseded by 0021

## Context

Composers keep their scores for years. A score that sounds different after an update cannot be trusted as a source.

## Decision

- An extension of the language does not change the output of a score that does not use it. The compiled bytes stay the same.
- A correction of a defect may change the output of the scores that it affects. The changelog says which scores change and why.

## Consequences

A new field has a default that gives the previous behaviour.

## How it is checked

The scores in the tests and the examples are compiled before and after the change, as PRG, SID and game build. Every difference is explained.

## Links

[ADR-0005](0005-language-extensions.md), [changelog](../../sidsource/CHANGELOG.md)
