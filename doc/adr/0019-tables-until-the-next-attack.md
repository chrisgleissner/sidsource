# 0019. The tables of an instrument can go on until the next attack

Date: 2027-01-01

Topic: Language

Status: Proposed

## Context

SIDSource stops the wavetable and the pulse table when the gate closes. In four trackers that were measured the tables go on after a release, and some or all of them in a hard restart. Of 288 songs of one tracker, 245 cannot reach the limit of [ADR-0003](0003-fidelity.md) while the tables stand in the restart. The songs can be written today with a tie before every note, but the texts then nearly double, against [ADR-0004](0004-readable-text.md).

## Decision

- An instrument gets the field `tables_end` with the values `release` (default) and `next_attack`.
- `next_attack` keeps the wavetable and the pulse table of a note running after its release and through the hard restart, with the gate closed, until the next attack of the voice.
- The field belongs to the instrument whose tables run, and not to the note that follows.
- The gate stays closed, whatever a table step says. A waveform or test bit of the restart has priority over the table.

## Consequences

- Importers write a rest where a table still moves, and no longer a tie with `set: { gate: false }`.
- An exporter to a tracker whose tables stop in the restart reports the difference.
- A pulse table that stops in the restart and goes on after a release still needs the tie.

**Not met yet:** the field exists only in a prototype. With it, none of 68 converted songs reaches 99.5 % in SIDSource's own player, because other differences remain.

## How it is checked

The scenarios of the spec, the compiled bytes of all committed scores, and the match of real songs in SIDSource's own player with and without the field.

## Links

[Spec 0001](../specs/0001-tables-until-the-next-attack.md), [ADR-0021](0021-changes-before-version-1.md), [ADR-0022](0022-reasons-for-an-extension.md), [the players of the trackers](../../sidsource/doc/design/meaning.md)
