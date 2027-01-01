# What the language needs for an exact match with the trackers

State: 2027-01-01, SIDSource 1.8. For everybody who decides about the language or builds an extension.

## Summary

- **The list of all known gaps, with songs and decisions, is in [spec 0003](../../../doc/specs/0003-sidsource-1.9.md#songs).** It separates gaps of the language, limits of the player and defects of importers, and it names what is left out. This page holds the measurements behind the first two extensions, and the part that is still open.
- **Nothing is accepted yet.** The maintainer decided on 2027-01-01 that the missing constructs are to be added, within the decision records. All are designed as version 1.9. Only `tables_end` and `tempo.pitch_moves` have a prototype.
- **In the model the two raise the number of songs that can reach 99.5 %** by sound and registers from 6 to 117 of 288.
- **In SIDSource's own player 0 of 68 converted songs reach 99.5 %,** with or without them, because other differences remain. Both have to be corrected. [Conditions](#when-an-extension-is-accepted) says what each extension has to show.
- **171 of the 288 songs stay below 99.5 % in the model.** For 168 of them the reason is a pause of GoatTracker's pulse tables once in each pattern. A [general way to write it](#pauses-of-the-pulse-table) is still missing. The limit of 99.5 % stays.
- No part of this page is in the language. The schema, the parser and the player are unchanged.

## When an extension is accepted

Only the maintainer accepts a record. Before that, all points of [ADR-0005](../../../doc/adr/0005-language-extensions.md) have to be met, and in particular:

1. The product does what the spec says in each row of its table "Meaning", and each scenario has a test.
2. The songs are measured in SIDSource's own player with and without the extension, and the result is published as it is. A gain in the model alone is not enough.
3. All committed scores compile to the same bytes ([ADR-0007](../../../doc/adr/0007-existing-scores.md)).
4. The neutral reviewer has checked it ([ADR-0016](../../../doc/adr/0016-neutral-review.md)).

Then schema, specification, `language-fields.json`, parser, player, importers, exporters and tests change in one pull request.

The extensions do not replace the correction of the other differences between the model and SIDSource's own player. In 68 songs with both extensions the first cause is the frequency in 42, the filter in 31, the pulse width in 27 and the envelope in 22. A song can count more than once. The median match by sound rose from 46.0 to 60.9 %.

## What is open in the first two extensions

What the fields mean and cost is in their specs.

**[`tables_end`](../../../doc/specs/0001-tables-until-the-next-attack.md)**

- The prototype does not follow `hard_restart.wave` and `hard_restart.test` of the next note, and it does not have the value `hard_restart` and the mapping of tables. The spec says what has to happen.
- CheeseCutter moves its pulse table in the second of the two restart calls only. The field does not say that.

**[`pitch_moves`](../../../doc/specs/0002-pitch-rests-on-the-row.md)**

- Rows of irregular length: 84 of the 288 songs have them, and 38 of the 117 that pass. The prototype counts the rows of the grid of the song only. The spec says which rows count, and [the tempo of a pattern](../../../doc/specs/0009-tempo-of-a-pattern.md) lets a text have such rows.
- Three of the 68 songs get 2 to 5 points worse than with `tables_end` alone. The reason is not known.
- No MOD, XM, S3M or IT file was measured with the field. The module trackers were read in source code.

## Number of songs in the model

"Pass" is 99.5 % by sound and by registers. "No clear difference" means no clear difference in 99.5 % of the time.

| What the text can say | pass | no clear difference |
| --- | --- | --- |
| today | 6 | 42 |
| `tables_end` | 50 | 124 |
| `tables_end`, and the importer writes pulse sweeps as steps with their pauses | 65 | 136 |
| `pitch_moves` and pulse sweeps as steps, without `tables_end` | 16 | 66 |
| **both, pulse sweeps as steps** | **117** | **262** |

## Pauses of the pulse table

This is an open part of the design. The limit of 99.5 % needs it.

- **In each row.** GoatTracker with its default options leaves out the call that reads the next row, mostly two calls before the row starts. Existing steps can write it (`{ add: 16, frames: 5 }, { add: 0 }`), at a median of 154 steps instead of 36. Three of 62 texts pass the limit of 255 steps.
- **In each pattern.** GoatTracker's pulse table also rests in the first call of the last row of every pattern. This alone keeps 168 of 288 songs below 99.5 % by sound and registers, 160 of them with the default options. In 262 of the 288 songs no clear difference remains in 99.5 % of the time.

A rule that depends on the end of a pattern is excluded: it would describe one tracker ([ADR-0001](../../../doc/adr/0001-common-language.md)), and a pattern would sound different when a composer divides it. A way to write the pause has to be general, visible in the text, short, and exact. Existing constructs are tried first.

If the pause needs a field, its place and rules are in [spec 0003](../../../doc/specs/0003-sidsource-1.9.md#a-place-for-the-pauses-of-the-pulse-table).

## Free register writes

[ADR-0006](../../../doc/adr/0006-no-register-lists.md) excludes lists of writes. In a sample of 46 demanding tunes, 9 play samples or change registers within a call, and 4 write the gate or the envelope twice in a call. The language has constructs for both (`samples`, `oscillator`, `regate`). No group of tunes has shown a need for free writes.

## Periods of a vibrato

Measured with SIDSource 1.8 at 50 calls a second and a depth in register units: a `rate` for periods of 7, 8 and 9 calls gives 8 calls each time, and a `rate` for 10 and for 12 calls gives 12. With `depth` in semitones the mean period is right, with one call of jitter. [Spec 0007](../../../doc/specs/0007-exact-vibrato-and-late-slides.md) adds a period that is exact.

## How it was measured

- **Model:** an exact model of the GoatTracker 2 player. Each of the 288 songs was compared with itself, with one difference at a time. First subtune, 3,000 frames or up to 9,000 calls.
- **Own player:** 68 songs, 60 s, first subtune, converted with the prototype and played by SIDSource.
- **Other players:** register traces of HVSC tunes, 50 s each, and source code. The method reports about 4 % false pauses.
- **Not checked:** listening tests, hardware, other subtunes, anything after 60 s, and songs of other trackers in the model.

The prototype with its tests is the branch `audit/lang` ([pull request 146](https://github.com/chrisgleissner/sidsource/pull/146)). It is not meant to be merged.
