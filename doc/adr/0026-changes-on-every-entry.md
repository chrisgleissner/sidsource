# 0024. Filter and volume can change on every entry, and every entry can start early or late

Date: 2027-01-01

Topic: Language

Status: Proposed

## Context

Filter and volume belong to the SID, but `set` accepts them on a tie or a legato note only. In 323 decoded GoatTracker tunes 55 change the filter and 33 the volume beside a new note, and 36 change one of them before the first note. 80 of 240 converted songs close the gate before the first row of a pattern.

## Decision

- `set` takes the fields of the filter and `volume` on a new note and on a rest.
- Fields of the voice stay an error there. `with` and the tie say them.
- In a call, attack or release come first, then `set`, then the tables.
- Filter fields that `set` does not name keep their present values, also when another voice drives the filter ([ADR-0021](0021-sidsource-1.9.md)).
- `late` is allowed on rests and ties.

## Consequences

- A voice that is silent can control the filter of another one. A reader has to look at all voices of a SID to know its filter, as with filter tables today.
- The player needs the code of `set` for a voice that rests. Its cost was not measured.

**Not met yet:** there is no prototype.

## How it is checked

The scenarios of the spec, the compiled bytes of all committed scores, and the match of the songs with and without the forms.

## Links

[Spec 0006](../specs/0006-changes-on-every-entry.md), [ADR-0005](0005-language-extensions.md), [ADR-0021](0021-sidsource-1.9.md)
