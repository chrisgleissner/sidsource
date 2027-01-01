# 0029. A pulse table can pause in one call of each row, and go on across an attack

Date: 2027-01-01

Topic: Language

Status: Proposed

## Context

The pulse tables of several players stand still in one call of each row. GoatTracker's also pause once at the end of most patterns, and an instrument without a pulse program lets the running table go on. In a model of 336 songs, 134 reach the limit of [ADR-0003](0003-fidelity.md) with [ADR-0019](0019-tables-until-the-next-attack.md), [ADR-0020](0020-pitch-rests-on-the-row.md) and pauses that are written as table steps. 335 reach it when both pauses can be written.

## Decision

- A `pulsetable` gets the field `row_pause: n`, with the meaning that the word has in ADR-0020: in each row the table stands still for one player call, `n` calls before the next row; 0 is the first call of the row.
- `pulsetable: continue` in an instrument lets the running pulse table go on across the attack.
- A single pause is written as a jump into the rest of the table. `set: { pulsetable: pause }` was designed and is left out: its gain of 8.8 % of the lines is below the limit of [ADR-0030](0030-readable-text-can-justify-an-extension.md).
- The text never ties a pause to the end of a pattern. An importer writes the pause in the row where it happens.

## Consequences

- 335 of the 336 songs reach the limit in the model, with jumps for the single pauses. This is an upper limit, because the model takes for granted that the text can say everything else: 40 songs need `pulsetable: continue`, and 11 need rows of a part of a frame ([ADR-0021](0021-sidsource-1.9.md)).
- A jump names a place in the sweep. The text has to change when the sweep or the length of a note before it changes.
- An exporter to a tracker without such pauses reports the difference.

**Not met yet:** `row_pause` exists only in a prototype, which uses the rows of the song for every voice. `pulsetable: continue` has no prototype. In SIDSource's own player no converted song reaches the limit by sound and by registers, because other differences remain.

## How it is checked

The scenarios of the spec, the compiled bytes of all committed scores, and the match of real songs in SIDSource's own player with and without the words.

## Links

[Spec 0011](../specs/0011-pause-of-a-pulse-table.md), [ADR-0001](0001-common-language.md), [ADR-0004](0004-readable-text.md), [ADR-0020](0020-pitch-rests-on-the-row.md), [ADR-0030](0030-readable-text-can-justify-an-extension.md)
