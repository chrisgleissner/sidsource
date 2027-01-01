# 0022. A filter table can go on from the present filter, start later, wrap and run without a mode

Date: 2027-01-01

Topic: Language

Status: Proposed

## Context

The filter belongs to the SID, and trackers let a new filter table start from what is there, one call after the gate. SIDSource starts each table from fixed values in the call of the gate. 47 of 240 converted GoatTracker songs go on with the filter of the note before. In a model, the early start alone keeps 9 of 20 songs below 99.5 %.

## Decision

- A filter table gets `continue`, `delay` and `wrap`, with the words and units that pulse tables and vibrato have.
- `type` gets the value `none`.
- During a delay the filter does what it would do without the new note. All starts in one call read the filter as it was at the end of the call before.
- `delay` is a number of frames or a fraction that comes to whole player calls.
- The last cutoff, resonance, mode and routing are remembered while no table runs.
- Pulse and wave tables get no `delay`: a waiting first step says the same exactly.

## Consequences

- The sound of a note with `continue` depends on what was played before it, also at a loop.
- The cutoff can be continued without naming it, so a converted text needs no variants of an instrument.

**Not met yet:** there is no prototype.

## How it is checked

The scenarios of the spec, the compiled bytes of all committed scores, and the match of the 47 songs with and without the fields.

## Links

[Spec 0004](../specs/0004-filter-tables-that-go-on.md), [ADR-0005](0005-language-extensions.md), [ADR-0021](0021-sidsource-1.9.md)
