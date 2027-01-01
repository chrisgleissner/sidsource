# 0019. The tables of an instrument can go on until the next attack

Date: 2027-01-01

Topic: Language

Status: Accepted

## Context

SIDSource stops the wavetable and the pulse table when the gate closes. In four trackers that were measured the tables go on after a release, and some or all of them in a hard restart. Of 288 songs of one tracker, 245 cannot reach the limit of [ADR-0003](0003-fidelity.md) while the tables stand in the restart. The songs can be written today with a tie before every note, but the texts then nearly double, against [ADR-0004](0004-readable-text.md).

## Decision

- An instrument gets the field `tables_end`. The value names the event that ends the wavetable and the pulse table: `release` (default), `hard_restart` or `next_attack`.
- A mapping gives each table its own value. For a filter table, `hard_restart` lets it stand still in the hard restart of its voice, and `hard_restart` and `next_attack` keep the filter at a release. The values of the other two tables do not change who drives the filter.
- The reason is the readable text ([ADR-0022](0022-reasons-for-an-extension.md)): without the field a song has twice the lines in the median. 40 of 105 measured songs pass 99.5 % only with it.
- `next_attack` keeps the wavetable and the pulse table of a note running after its release and through the hard restart, with the gate closed, until the next attack of the voice.
- The field belongs to the instrument whose tables run, and not to the note that follows.
- The gate stays closed, whatever a table step says. A waveform or test bit of the restart has priority over the table.

## Consequences

- Importers write a rest where a table still moves, and no longer a tie with `set: { gate: false }`.
- An exporter to a tracker whose tables stop in the restart reports the difference.
- SID-Wizard and SID Factory II stop the pulse table in the restart only. `pulsetable: hard_restart` says this, and no tie is needed.

**Open before the code is merged:** the field exists only in a prototype, without `hard_restart` and the mapping. In a first measurement none of 68 converted songs reached 99.5 % with it, because of other differences. After corrections of the player and the importer 40 of 105 songs do.

## How it is checked

The scenarios of the spec, the compiled bytes of all committed scores, and the match of real songs in SIDSource's own player with and without the field.

## Links

[Spec 0001](../specs/0001-tables-until-the-next-attack.md), [ADR-0021](0021-changes-before-version-1.md), [ADR-0022](0022-reasons-for-an-extension.md), [the players of the trackers](../../sidsource/doc/design/meaning.md)
