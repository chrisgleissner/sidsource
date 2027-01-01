# 0020. The pitch can rest in the first call of each row

Date: 2027-01-01

Topic: Language

Status: Accepted

## Context

Module trackers (MOD, XM, S3M, IT) and GoatTracker 1 and 2 move slides only between the rows; GoatTracker does the same with vibrato and glides. SIDSource moves the pitch in every call and has no construct for a pause. In a model of one tracker, 65 of 288 songs reach the limit of [ADR-0003](0003-fidelity.md) with the best text of today and `tables_end` ([ADR-0019](0019-tables-until-the-next-attack.md)), and 117 with the pause. Without `tables_end` the pause brings 16.

## Decision

- A frame grid gets the field `row_pause: { pitch: n }`. In one call of each row, `n` player calls before the next row, vibrato, slides and glides stand still; 0 is the first call of the row. Their delay and duration count only the calls that move.
- Pulse tables have the same word with the same rule ([ADR-0029](0029-pause-of-a-pulse-table.md)). Their number stands in the instrument, because the tables of one song can rest in different calls.
- The rows are those of the grid that the voice plays. A track or a section with a grid of its own has its own value.
- A `bend` in beats beside it is refused.

## Consequences

- This record is useful only together with ADR-0019, and for most songs with ADR-0029.
- An earlier draft named the field `pitch_moves: between_rows` and refused a pause for pulse tables. The prototype still has that name.

**Open before the code is merged:** the field exists only in a prototype, which does not follow rows of irregular length. In a first measurement none of 68 converted songs reached 99.5 % with it in SIDSource's own player; it was not repeated.

## How it is checked

The scenarios of the spec, the compiled bytes of all committed scores, and the match of real songs in SIDSource's own player with and without the field.

## Links

[Spec 0002](../specs/0002-pitch-rests-on-the-row.md), [ADR-0001](0001-common-language.md), [ADR-0022](0022-reasons-for-an-extension.md), [ADR-0019](0019-tables-until-the-next-attack.md)
