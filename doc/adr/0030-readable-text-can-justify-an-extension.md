# 0030. A clearly shorter, more readable text can justify an extension

Date: 2027-01-01

Topic: Language

Status: Proposed

## Context

[ADR-0005](0005-language-extensions.md) adds a field or a value "only when the current language cannot match existing songs precisely and nothing else helps". Several constructs of trackers can be written exactly in SIDSource 1.8, but only with a second entry for each note, or with a copy of an instrument or a table for each place. [ADR-0004](0004-readable-text.md) calls such texts a defect. The maintainer decided on 2027-01-01 that a clearly shorter, more readable text also counts as a reason to extend the language.

## Decision

This record takes the place of ADR-0005. A field or a value is added in one of two cases, when nothing else helps:

1. The current language cannot match existing songs precisely.
2. The current language can match them, and the text becomes **clearly shorter and more readable**.

Case 2 is measured with the figures of ADR-0004, on real songs that need the construct:

- At least ten songs. Each is written twice: with the construct, and with the best text of the current language that an importer can write and a person would accept. Both forms play the same.
- In the median of these songs the text has at least **10 % fewer lines**, in the same layout.
- The number of characters falls too, and the longest line does not grow.

In both cases the extension

- comes after existing constructs, the importers, the exporters and the player were tried;
- is needed by several real songs, with their number;
- has a proven benefit, measured with a prototype;
- is general and does not belong to one tracker ([ADR-0001](0001-common-language.md));
- is as clear as the rest of the language: a musical word instead of raw numbers, with a unit and a range that the validator checks;
- keeps the output of existing scores ([ADR-0007](0007-existing-scores.md)).

Widening an existing field is preferred to adding a new one.

## Consequences

- **Why 10 %.** A line width of 110 instead of 120 columns changes the number of lines by up to 9 % without any change of the language. A smaller gain can come from the layout alone. The limit was set after the figures were known, so the table shows what other limits would do.

| Construct | Songs | Fewer lines | Fewer characters | At 10 % |
| --- | --- | --- | --- | --- |
| `tables_end` against a tie before each note ([0001](../specs/0001-tables-until-the-next-attack.md)) | 10 | 47 % | not measured | in |
| `row_pause` against steps with their pauses ([0011](../specs/0011-pause-of-a-pulse-table.md)) | 236 | 12.2 % | 16.7 % | in; the steps are not exact either |
| `pulsetable: continue` against an instrument for each place (0011), estimated | 189 | 12.3 % | not measured | in |
| envelope in a wavetable step ([0005](../specs/0005-envelope-in-a-wavetable.md)), estimated | 15 | 9.6 % | 9.8 % | out |
| `pause` at one place of a pulse table (0011) | 233 | 8.8 % | 8.5 % | out |
| key tracking ([0008](../specs/0008-key-tracking.md)), estimated | 57 | 4 to 7 % | not measured | out |
| tempo of a pattern ([0009](../specs/0009-tempo-of-a-pattern.md)) | 91 | none; longer in 65 songs | not measured | out |
| `delay` of a slide ([0007](../specs/0007-exact-vibrato-and-late-slides.md)) | 30 and 26 | none | none | out |

- A limit of 5 % would add the envelope and `pause`, and perhaps key tracking. With a limit of 15 % only `tables_end` would pass case 2; `row_pause` and `pulsetable: continue` would then have to stand on case 1.
- The longest line was not compared for any row. It and the estimated rows have to be measured with a prototype before a record is accepted.
- Each extension has a spec in [doc/specs](../specs/README.md), written from the template, and its own record here that links to it. Specification, schema, player, importers, exporters, documentation and tests change together.
- When the maintainer accepts this record, ADR-0005 is set to "Superseded by 0030", the sentence "only as a last resort" in `AGENTS.md` changes with it, and the records that link to ADR-0005 stay valid. ADR-0002 says "as a last resort" in passing; its decision does not change.

## How it is checked

As in ADR-0005, `sidsource/test/repo/languageDecisions.test.mjs` compares the schema with [language-fields.json](language-fields.json) and asks for an accepted record behind each change. For case 2 the spec holds a table with the number of songs, the median of the lines and characters in both forms, and the longest line. The review repeats the count on a part of the songs.

## Links

[ADR-0004](0004-readable-text.md), [ADR-0005](0005-language-extensions.md), [Spec 0003](../specs/0003-sidsource-1.9.md), [spec template](../specs/_TEMPLATE.md)
