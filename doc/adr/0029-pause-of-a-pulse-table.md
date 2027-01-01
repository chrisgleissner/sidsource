# 0029. A pulse table can pause, in each row or once, and go on across an attack

Date: 2027-01-01

Topic: Language

Status: Proposed

## Context

In GoatTracker a pulse table stands still in one call of each row, and once where some commands stand, and an instrument without a pulse program leaves the running table on. Register traces show the pause of the rows in five more players. SIDSource moves the table in every call and ends it at the attack.

## Decision

- An instrument gets `row_pause: { pulsetable: n }`, beside `tempo.row_pause: { pitch: n }` ([ADR-0020](0020-pitch-rests-on-the-row.md)).
- `set: { pulsetable: pause }` holds the table for one call.
- `pulsetable: continue` in an instrument keeps the width and the running table across the attack.

## Consequences

- In an exact model 335 of 336 songs pass with the pauses, 134 without.
- In the texts of 276 songs, played by the reference against a model of the original player, the pulse width is right in all but 0.5 % of the calls in 221. Without the fields it is in 70.
- A jump into the rest of the table says `pause` too. In 37 of 48 songs both texts play the same for 10,000 calls, and `pause` saves 4.7 % of the lines in the median and up to 25 %. In the other 11 the text with jumps plays something else. The text with `pause` does not depend on the sweep.

**Not met yet:** the prototype has the pause in the table instead of the instrument, and it has no `pulsetable: continue`.

## How it is checked

The scenarios of the spec, the compiled bytes of all committed scores, and the pulse registers of the songs with and without the fields.

## Links

[Spec 0011](../specs/0011-pause-of-a-pulse-table.md), [spec 0003](../specs/0003-sidsource-1.9.md), [ADR-0022](0022-reasons-for-an-extension.md)
