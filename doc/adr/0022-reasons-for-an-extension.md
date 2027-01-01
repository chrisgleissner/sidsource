# 0022. The language is extended for precision or for a clearly more readable text

Date: 2027-01-01

Topic: Language

Status: Accepted

## Context

[ADR-0005](0005-language-extensions.md) allowed an extension only when the language could not match existing songs precisely. Some effects of real songs can be written exactly, but only with a second entry for each note or with many copies of an instrument or a table. [ADR-0004](0004-readable-text.md) calls such texts a defect.

The maintainer decided that a clearly shorter, more readable text also counts as a reason to extend the language. ADR-0005 also asked that existing scores keep their output. [ADR-0021](0021-changes-before-version-1.md) has the rules for that now. This record replaces ADR-0005. The rules that still apply are repeated here.

## Decision

A field or a value is added for one of two reasons:

1. The current language cannot match existing songs precisely.
2. The current language can match them, but the new form makes the text clearly shorter and more readable.

For the second reason the spec shows both texts for real songs that need the form. Both play the same registers. The old text is the best one that a person would accept. The spec gives the number of lines, the number of characters and the longest line of both, and the maintainer decides on these figures.

In both cases the extension

- comes after existing constructs, the importers, the exporters and the player were tried;
- is needed by several real songs, with their number;
- has a proven benefit, measured with a prototype;
- is general and does not belong to one tracker ([ADR-0001](0001-common-language.md));
- is as clear as the rest of the language: a musical word instead of raw numbers, with a unit and a range that the validator checks;
- has one defined result, or a clear refusal, together with every other form.

Changing or widening an existing form is preferred to adding a new one.

This also replaces the words "as a last resort" in [ADR-0002](0002-conversion-through-the-text.md). Where an accepted record links to ADR-0005 for the conditions of an extension, this record applies.

## Consequences

- Each extension has a spec in [doc/specs](../specs/README.md), written from the template, and its own record here that links to it. The spec has the need, the songs and the scenarios before the design. The record has the decision.
- Specification, schema, player, importers, exporters, documentation and tests change together.
- The language may grow for readability. The figures in the spec keep small gains out.

## How it is checked

`sidsource/test/repo/languageDecisions.test.mjs` compares the schema with [language-fields.json](language-fields.json). The file also holds a hash of the whole schema. Every change of the schema fails the test until the file names the accepted record behind it; the record has to link to a complete spec. A change of descriptions only is entered as wording.

The test cannot see a parser that accepts more than the schema, a changed sentence in the specification, or a player that plays the same text differently. The review checks these, and repeats the figures on a part of the songs.

## Links

Replaces [ADR-0005](0005-language-extensions.md). [ADR-0004](0004-readable-text.md), [ADR-0021](0021-changes-before-version-1.md), [spec template](../specs/_TEMPLATE.md), [language-fields.json](language-fields.json), [design rationale](../../sidsource/doc/design/language-rationale.md)
