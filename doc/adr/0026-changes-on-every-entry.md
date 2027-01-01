# 0026. Filter and volume can change on every entry

Date: 2027-01-01

Topic: Language

Status: Proposed

## Context

The filter and the volume belong to the SID, and trackers change them in any row: beside a new note (55 and 33 of 323 songs), in a rest, and before the first note (36 songs). 80 of 240 songs have a rest that begins before its pattern. SIDSource accepts these changes on ties and legato notes only, and a change there takes the filter away from the voice that drives it.

## Decision

- On new notes and rests `set` takes `filter`, `filtertable` and `volume`. Fields of the voice stay refused there.
- `set: { filter: { ... } }` changes only the values that it names, in the filter that sounds, whoever drives it.
- The flat filter fields of `set` keep their meaning and their place.
- `late` is allowed on rests and ties.

## Consequences

- An importer does not have to split notes for a filter command.
- A composer has two forms for a filter change until a major version removes the older one.

**Not met yet:** there is no prototype, so the gain in the product is not measured.

## How it is checked

The scenarios of the spec, the compiled bytes of all committed scores, and the match of the 55, 33, 36 and 80 songs.

## Links

[Spec 0006](../specs/0006-changes-on-every-entry.md), [spec 0003](../specs/0003-sidsource-1.9.md), [ADR-0021](0021-changes-before-version-1.md)
