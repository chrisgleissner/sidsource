# Architecture decision records

These records state what SIDSource is and which rules every change follows. A change that conflicts with an accepted record is not merged. Either the change is adapted, or the maintainer first accepts a new record that replaces the old one.

## Records

The topics go from the core of the product to the work on the project. Start with Product. A superseded record no longer applies; it stays for its history.

### Product

| No. | Decision | Date | Status |
| --- | --- | --- | --- |
| [0001](0001-common-language.md) | SIDSource is a common language for SID songs. A text has one meaning. | 2026-12-31 | Accepted |
| [0002](0002-conversion-through-the-text.md) | Every conversion goes through the text. | 2026-12-31 | Accepted |
| [0003](0003-fidelity.md) | A converted song matches the original by at least 99.5 %, and no loss is silent. | 2026-12-31 | Accepted |
| [0004](0004-readable-text.md) | A person can read and edit every text. | 2026-12-31 | Accepted |

### Language

| No. | Decision | Date | Status |
| --- | --- | --- | --- |
| [0005](0005-language-extensions.md) | The language is extended only as a last resort. | 2026-12-31 | Superseded by 0022 |
| [0006](0006-no-register-lists.md) | A song is written as music, not as a list of register writes. | 2026-12-31 | Accepted |
| [0007](0007-existing-scores.md) | Existing scores keep their output. | 2026-12-31 | Superseded by 0021 |
| [0008](0008-language-versions.md) | Every score names its language version; a new version only adds. | 2026-12-31 | Superseded by 0021 |
| [0009](0009-strict-validation.md) | An invalid score is refused with its place; nothing is guessed. | 2026-12-31 | Accepted |
| [0019](0019-tables-until-the-next-attack.md) | The tables of an instrument can go on until the next attack. | 2027-01-01 | Accepted |
| [0020](0020-pitch-rests-on-the-row.md) | The pitch can rest in one call of each row. | 2027-01-01 | Accepted |
| [0021](0021-changes-before-version-1.md) | The version of the language follows semantic versioning. A breaking change needs a demonstrated benefit, and breaking changes are collected. | 2027-01-01 | Accepted |
| [0022](0022-reasons-for-an-extension.md) | The language is extended for precision or for a clearly more readable text. | 2027-01-01 | Accepted |
| [0023](0023-sidsource-1.9.md) | SIDSource 1.9 adds its parts at once; they share words, clocks and one order of a call. | 2027-01-01 | Accepted |
| [0024](0024-filter-tables-that-go-on.md) | A filter table can go on from the present filter, start later, wrap, and have no mode. | 2027-01-01 | Accepted |
| [0025](0025-envelope-in-a-wavetable.md) | A wavetable step cannot set the envelope; a tie says it. | 2027-01-01 | Rejected |
| [0026](0026-changes-on-every-entry.md) | Filter and volume can change on every entry, and a rest can start early or late. | 2027-01-01 | Accepted |
| [0027](0027-exact-vibrato.md) | A vibrato can name its period in frames and its first rise. | 2027-01-01 | Accepted |
| [0028](0028-key-tracking.md) | A pulse width or a cutoff does not follow the pitch of the note; an instrument for each pitch says it. | 2027-01-01 | Rejected |
| [0029](0029-pause-of-a-pulse-table.md) | A pulse table can pause, in each row or once, and go on across an attack. | 2027-01-01 | Accepted |
| [0030](0030-fm-voices.md) | A score can play the FM chip of a sound expander (for the version after 1.9). | 2027-01-01 | Proposed |
| [0031](0031-tempo-of-a-pattern.md) | A pattern can have a tempo of its own. | 2027-01-01 | Rejected |

### Player

| No. | Decision | Date | Status |
| --- | --- | --- | --- |
| [0010](0010-generated-player.md) | One generated player serves every output, with only the parts that a score uses. | 2026-12-31 | Accepted |

### Conversion

| No. | Decision | Date | Status |
| --- | --- | --- | --- |
| [0011](0011-format-registry.md) | Every format is one registry entry that declares what it can hold. | 2026-12-31 | Accepted |
| [0012](0012-independent-evidence.md) | A check passes only with positive, independent evidence. | 2026-12-31 | Accepted |

### Tools

| No. | Decision | Date | Status |
| --- | --- | --- | --- |
| [0013](0013-deterministic-output.md) | The same input, options and tools give the same bytes. | 2026-12-31 | Accepted |
| [0014](0014-local-operation.md) | SIDSource works offline, on Node.js alone. | 2026-12-31 | Accepted |
| [0015](0015-command-line-contract.md) | Commands have stable exit codes and separate data from messages. | 2026-12-31 | Accepted |

### Project

| No. | Decision | Date | Status |
| --- | --- | --- | --- |
| [0016](0016-neutral-review.md) | A neutral reviewer checks fidelity and language changes. | 2026-12-31 | Accepted |
| [0017](0017-third-party-material.md) | Third-party music and players are not shipped without permission. | 2026-12-31 | Accepted |
| [0018](0018-licence-of-the-output.md) | SIDSource is GPL; composers may release their songs under any terms. | 2026-12-31 | Accepted |

## Check a change

Answer these questions in the pull request when a change touches the language, an importer, an exporter, the reconstruction or the player:

1. Does the text mean the same, whichever program the song came from? (0001)
2. Does the converter use only the text? (0002)
3. What is the match on real songs, in SIDSource's player and in the target's player? Is every loss shown? (0003)
4. How long are the texts, and can a person edit them? (0004)
5. Does the change add to the language? For which reason, and which record accepts it? (0022)
6. Do existing scores play the same? If not, which form changed, what is the demonstrated benefit, and why is a workaround not enough? (0021)
7. Who reviewed it, and what did the reviewer measure? (0016)
8. Does the change conflict with one of the other records? Name it.

The test `languageDecisions.test.mjs` answers a part of question 5: it fails when the schema has a field or a value that is neither in the list of SIDSource 1.8 nor assigned to an accepted record.

## Write a record

Copy [the template](_TEMPLATE.md) to `NNNN-short-name.md`, one file for each decision. The format is that of Michael Nygard (title, date, status, context, decision, consequences) with three additions: topic, how it is checked, and links. The status is Proposed, Accepted, Rejected or "Superseded by" with the number.

- **Number:** the next free one, whatever the topic. It is the name of the record and says nothing about its topic or importance. A number is never changed and never used again, so links keep working.
- **Topic:** one of Product, Language, Player, Conversion, Tools and Project. The list above is grouped by it, so a record that is written later appears beside the related ones. A new topic is added only when a record fits none of them.
- **Change:** an accepted record is not rewritten. On 2027-01-01 the maintainer had ADR-0004 made more precise in place; its date line says so. A changed decision gets a new record, and the old one stays and is set to "Superseded by" the new number.

Decisions inside one feature stay in its [spec](../specs/README.md).
