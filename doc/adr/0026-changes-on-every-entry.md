# 0026. Filter and volume can change on every entry

Date: 2027-01-01

Topic: Language

Status: Accepted

## Context

The filter and the volume belong to the SID, and trackers change them in any row: the filter or the volume beside a new note (55 and 33 of 323 songs), in a rest, and before the first note (36 songs). 80 of 240 songs have a rest that begins before its pattern. SIDSource accepts these changes on ties and legato notes only.

## Decision

- On new notes and rests `set` takes its filter fields, `filtertable` and `volume`, with the meaning that they have on a tie. Fields of the voice stay refused there.
- There is no second form for a change of the filter that another voice drives. 9 of 336 songs have such a change. The `set` in the voice whose table runs changes the same table, as long as this voice still has it after the release of its entry. A new note with a filter table of its own replaces it, and `set` then changes the new table.
- `late` is allowed on rests.

## Consequences

- An importer does not have to split notes for a filter command.
- In the 9 songs the filter command moves to another voice, and a held note there gets a tie.

**Open before the code is merged:** there is no prototype, so the gain in the product is not measured.

## How it is checked

The scenarios of the spec, the compiled bytes of all committed scores, and the match of the 55, 33, 36 and 80 songs.

## Links

[Spec 0006](../specs/0006-changes-on-every-entry.md), [spec 0003](../specs/0003-sidsource-1.9.md), [ADR-0021](0021-changes-before-version-1.md)
