# 0020. The pitch can rest in the first call of each row

Date: 2027-01-01

Topic: Language

Status: Proposed

## Context

Module trackers (MOD, XM, S3M, IT) and GoatTracker 1 and 2 move slides only between the rows; GoatTracker does the same with vibrato and glides. SIDSource moves the pitch in every call and has no construct for a pause. In a model of one tracker, 65 of 288 songs reach the limit of [ADR-0003](0003-fidelity.md) with the best text of today and `tables_end` ([ADR-0019](0019-tables-until-the-next-attack.md)), and 117 with the pause. Without `tables_end` the pause brings 16.

## Decision

- A frame grid gets the field `pitch_moves` with the values `every_call` (default) and `between_rows`.
- With `between_rows`, vibrato, slides and glides stand still in the first call of each row. Their delay and duration count only the calls that move.
- The rows are those of the grid that the voice plays. A track, section or pattern with a grid of its own has its own value.
- Pulse tables, wavetables and the filter are not affected. The language gets no pause for pulse tables in a call of its own: only one family of players has it, and existing steps can write it.

## Consequences

- This record is useful only together with ADR-0019.
- A song of GoatTracker whose long pulse sweeps rest in each row needs about 4 times as many pulse steps as with a field of its own.
- 171 of the 288 songs stay below 99.5 % by sound and registers. For 168 of them the cause is that their pulse tables also rest once in each pattern, which no general rule describes. In 262 of the 288 no clear difference remains in 99.5 % of the time. ADR-0003 is not met for these songs; the conversion names the difference.

**Not met yet:** the field exists only in a prototype, which does not follow rows of irregular length. With it, none of 68 converted songs reaches 99.5 % in SIDSource's own player.

## How it is checked

The scenarios of the spec, the compiled bytes of all committed scores, and the match of real songs in SIDSource's own player with and without the field.

## Links

[Spec 0002](../specs/0002-pitch-rests-on-the-row.md), [ADR-0001](0001-common-language.md), [ADR-0005](0005-language-extensions.md), [ADR-0019](0019-tables-until-the-next-attack.md)
