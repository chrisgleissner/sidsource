# Architecture decision records

These records state what SIDSource is and which rules every change follows. A change that conflicts with an accepted record is not merged. Either the change is adapted, or the maintainer first accepts a new record that replaces the old one.

| No. | Decision | Date | Status |
| --- | --- | --- | --- |
| [0001](0001-common-language.md) | SIDSource is a common language for SID songs. A text has one meaning. | 2026-12-31 | Accepted |
| [0002](0002-conversion-through-the-text.md) | Every conversion goes through the text. | 2026-12-31 | Accepted |
| [0003](0003-fidelity.md) | A converted song matches the original by at least 99.5 %, and no loss is silent. | 2026-12-31 | Accepted |
| [0004](0004-readable-text.md) | A person can read and edit every text. | 2026-12-31 | Accepted |
| [0005](0005-language-extensions.md) | The language is extended only as a last resort. | 2026-12-31 | Accepted |
| [0006](0006-existing-scores.md) | Existing scores keep their output. | 2026-12-31 | Accepted |
| [0007](0007-neutral-review.md) | A neutral reviewer checks fidelity and language changes. | 2026-12-31 | Accepted |

## Check a change

Answer these questions in the pull request when a change touches the language, an importer, an exporter, the reconstruction or the player:

1. Does the text mean the same, whichever program the song came from? (0001)
2. Does the converter use only the text? (0002)
3. What is the match on real songs, in SIDSource's player and in the target's player? Is every loss shown? (0003)
4. How long are the texts, and can a person edit them? (0004)
5. Does the change add to the language? Which record accepts it? (0005)
6. Do existing scores compile to the same bytes? (0006)
7. Who reviewed it, and what did the reviewer measure? (0007)

The test `languageDecisions.test.mjs` answers a part of question 5: it fails when the schema has a field or a value that is neither in the list of SIDSource 1.8 nor assigned to an accepted record.

## Write a record

One file for each decision, numbered in chronological order: title, date, status, context, decision, consequences, how it is checked, links. The status is Proposed, Accepted, Rejected or "Superseded by" with the number.

An accepted record is not rewritten. A changed decision gets a new record, and the old one stays and is set to "Superseded by" the new number. Decisions inside one feature stay in its [spec](../specs/README.md).
