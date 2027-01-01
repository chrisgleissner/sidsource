# 0024. A filter table can go on from the present filter

Date: 2027-01-01

Topic: Language

Status: Proposed

## Context

The filter belongs to the SID, and trackers let a new filter table start from what is there, one call after the gate. SIDSource starts each table from fixed values in the call of the gate. 47 of 240 converted GoatTracker songs go on with the filter of the note before. In a model, the early start alone keeps 9 of 20 songs below 99.5 %. 9 songs of SID Factory II and SID-Wizard play a voice through the filter without a mode.

## Decision

- A filter table gets `continue`, `delay` and `wrap`, with the words and units that pulse tables and vibrato have.
- `type` gets the value `none`.
- During a delay the filter does what it would do without the new note.
- Pulse and wave tables get no `delay`: a waiting first step says the same exactly.

## Consequences

- The sound of a note with `continue` depends on what was played before it, also at a loop.
- The cutoff can be continued without naming it, so a converted text needs no variants of an instrument.

**Not met yet:** there is no prototype, so the gain in the product is not measured.

## How it is checked

The scenarios of the spec, the compiled bytes of all committed scores, and the match of the 47 songs with and without the fields.

## Links

[Spec 0004](../specs/0004-filter-tables-that-go-on.md), [spec 0003](../specs/0003-sidsource-1.9.md), [ADR-0022](0022-reasons-for-an-extension.md)
