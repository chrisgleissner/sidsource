# 0005. The language is extended only as a last resort

Date: 2026-12-31

Topic: Language

Status: Accepted

## Context

Every field of the language has to be learned, documented, validated, played and converted. Fields that were added for one song or for a possible use make the language harder for everybody.

## Decision

A field or a value is added only when the current language cannot match existing songs precisely and nothing else helps. The extension

- comes after existing constructs, the importers, the exporters and the player were tried;
- is needed by several real songs, with their number;
- has a proven benefit, measured with a prototype;
- is general and does not belong to one tracker ([0001](0001-common-language.md));
- is as clear as the rest of the language: a musical word instead of raw numbers, with a unit and a range that the validator checks;
- keeps the output of existing scores ([0007](0007-existing-scores.md)).

Widening an existing field is preferred to adding a new one.

## Consequences

- Each extension has a spec in [doc/specs](../specs/README.md), written from the template, and its own record here that links to it. The spec has the need, the songs and the scenarios before the design. The record has the decision.
- Specification, schema, player, importers, exporters, documentation and tests change together.

## How it is checked

`sidsource/test/repo/languageDecisions.test.mjs` compares the schema with [language-fields.json](language-fields.json). A new field or value fails the test until it is assigned to an accepted record that links to a complete spec.

## Links

[Spec template](../specs/_TEMPLATE.md), [language-fields.json](language-fields.json), [design rationale](../../sidsource/doc/design/language-rationale.md), [ADR-0007](0007-existing-scores.md)
