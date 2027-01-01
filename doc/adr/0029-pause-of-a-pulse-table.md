# 0029. A pulse table can pause, in each row or once, and go on across an attack

Date: 2027-01-01

Topic: Language

Status: Proposed

## Context

In GoatTracker a pulse table stands still in one call of each row, and once where some commands stand, and an instrument without a pulse program leaves the running table on. Register traces show the pause of the rows in five more players. SIDSource moves the table in every call and ends it at the attack.

## Decision

- An instrument gets `row_pause: { pulsetable: n }`, beside `tempo.row_pause: { pitch: n }` ([ADR-0020](0020-pitch-rests-on-the-row.md)).
- `set: { pulsetable: pause }` holds the table for one call.
- `pulsetable: continue` in an instrument keeps the running table across the attack.

## Consequences

- In an exact model 335 of 336 songs pass with the pauses, 134 without. In the played texts of 276 songs the width is right in all but 0.5 % of the calls in 204, and in 70 without the fields.
- A jump into the rest of the table says `pause` too. In 48 songs whose two texts sound the same, `pause` saves 4.6 % of the lines in the median and up to 32 %. Its text does not depend on the sweep.

**Not met yet:** the prototype has the pause in the table instead of the instrument, and it has no `pulsetable: continue`.

## How it is checked

The scenarios of the spec, the compiled bytes of all committed scores, and the pulse registers of the songs with and without the fields.

## Links

[Spec 0011](../specs/0011-pause-of-a-pulse-table.md), [spec 0003](../specs/0003-sidsource-1.9.md), [ADR-0022](0022-reasons-for-an-extension.md)
