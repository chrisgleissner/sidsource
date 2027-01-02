# 0024. A filter table can go on from the present filter

Date: 2027-01-01

Topic: Language

Status: Accepted

## Context

The filter belongs to the SID, and trackers let a new filter table start from what is there, one call after the gate. SIDSource starts each table from fixed values in the call of the gate. 47 of 240 converted GoatTracker songs go on with the filter of the note before. In a model, the early start alone keeps 9 of 20 songs below 99.5 %. In four SID Factory II songs the first row of the filter program of an instrument has no mode. It sounds for one call, one call after the gate, 722 times in all in 3,000 calls of each song, and 1.8 cannot switch the mode off while a table of the voice runs.

## Decision

- A filter table gets `continue`, `delay` and `wrap`, with the words and units that pulse tables and vibrato have.
- `continue` copies the values and the voices of the table that drives the filter when the new one starts. It copies the voices, not the rule by which they came there.
- A table with `delay` cannot be started by `set`, and a `set` of filter values does not cancel a waiting one.
- `type` gets the value `none`, in a step and in `set`. It belongs to the table in which it stands, and `set.filtertable` moves this table without changing it.
- During a delay the filter does what it would do without the new note.
- Pulse and wave tables get no `delay`: a waiting first step says the same, because the old table ends with the attack.

## Consequences

- The sound of a note with `continue` depends on what was played before it, also at a loop.
- The cutoff can be continued without naming it, so a converted text needs no variants of an instrument.

**Open before the code is merged:** there is no prototype, so the gain in the product is not measured.

## How it is checked

The scenarios of the spec, the compiled bytes of all committed scores, and the match of the 47 songs with and without the fields.

## Links

[Spec 0004](../specs/0004-filter-tables-that-go-on.md), [spec 0003](../specs/0003-sidsource-1.9.md), [ADR-0022](0022-reasons-for-an-extension.md)
