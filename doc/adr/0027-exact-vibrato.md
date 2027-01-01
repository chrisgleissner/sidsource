# 0027. A vibrato can name its period and its first rise

Date: 2027-01-01

Topic: Language

Status: Accepted

## Context

Trackers count the calls of a vibrato. SIDSource names cycles a second and rounds to a multiple of four calls. 164 of 336 GoatTracker songs have another period, 62 songs are faster than 12 Hz, and 12 SID-Wizard songs swing to one side.

## Decision

- `vibrato` gets `period` and `rise` in frames, wherever 1.8 takes a vibrato.
- `period` needs `depth_reg` and excludes `rate` and `fade`. Only the vibrato of a note is merged, as in 1.8, and the result is validated.
- `rate` keeps its rounding.
- A depth that grows gets no field. 11 songs of one tracker have it, and `add` steps of a wavetable say it in register units.

## Consequences

- The start and the period of the vibrato in the players of four trackers can be written exactly in register units.
- Two ways to name the speed exist, one musical and one exact.

**Open before the code is merged:** there is no prototype, so the gain in the product is not measured.

## How it is checked

The scenarios of the spec, whose values were calculated from the rules of the trackers, and the frequency registers of the songs.

## Links

[Spec 0007](../specs/0007-exact-vibrato-and-late-slides.md), [spec 0003](../specs/0003-sidsource-1.9.md), [ADR-0022](0022-reasons-for-an-extension.md)
