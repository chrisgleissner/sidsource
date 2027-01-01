# 0029. A pulse table can pause for one call

Date: 2027-01-01

Topic: Language

Status: Proposed

## Context

The pulse tables of several players stand still in one call of each row. GoatTracker's also pause once at the end of most patterns. In a model of 288 songs, 117 reach the limit of [ADR-0003](0003-fidelity.md) with [ADR-0019](0019-tables-until-the-next-attack.md), [ADR-0020](0020-pitch-rests-on-the-row.md) and pauses that are written as table steps. Steps cannot say the rest: after a pause at the end of a pattern the later pauses come one call late, and a table with all pauses needs more than 255 steps in 47 to 153 songs.

## Decision

- A `pulsetable` gets the field `row_pause: n`. In each row the table stands still for one player call, `n` calls before the next row; 0 is the first call of the row.
- `set: { pulsetable: pause }` on an entry without an attack lets the running pulse table stand still for one player call.
- In such a call the width stays and the step does not count. The pitch, the wavetable and the filter are not affected.
- The text never ties a pause to the end of a pattern. An importer writes the pause in the row where it happens.

The field stands in the table and not in the frame grid, because 26 of the 288 songs have instruments whose tables rest in different calls. The word `pulse_moves`, which the draft of SIDSource 1.9 reserves for the grid, is not needed.

This replaces one sentence of the decision in ADR-0020: "The language gets no pause for pulse tables in a call of its own".

## Consequences

- With both words 287 of the 288 songs reach the limit in the model. This is an upper limit: 36 songs also need pulse tables that go on across an attack, which the importer has to write as tables of their own, and 9 songs have rows that are not a whole number of frames, which `tempo.frames` cannot say.
- `pause` conflicts with a sentence of [ADR-0005](0005-language-extensions.md): "A field or a value is added only when the current language cannot match existing songs precisely and nothing else helps." With `row_pause`, a jump into a copy of the rest of the table is as exact. Accepting this record accepts the exception, for the reason of [ADR-0004](0004-readable-text.md): repeated material appears once. Without the exception only `row_pause` is added, and importers write the jump.
- `row_pause` needs the rows of the tracker. 86 of the 288 songs have rows of several lengths and depend on grids for tracks and sections, as ADR-0020 does.
- An exporter to a tracker without such pauses reports the difference.

**Not met yet:** both words exist only in a prototype, which uses the rows of the song for every voice. In SIDSource's own player no converted song reaches the limit by sound and by registers, because other differences remain.

## How it is checked

The scenarios of the spec, the compiled bytes of all committed scores, and the match of real songs in SIDSource's own player with and without the words.

## Links

[Spec 0011](../specs/0011-pause-of-a-pulse-table.md), [ADR-0001](0001-common-language.md), [ADR-0004](0004-readable-text.md), [ADR-0005](0005-language-extensions.md), [ADR-0020](0020-pitch-rests-on-the-row.md)
