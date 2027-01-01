# 0027. A vibrato can name its period, its first rise and its growth

Date: 2027-01-01

Topic: Language

Status: Proposed

## Context

Trackers count the calls of a vibrato. SIDSource names cycles a second and rounds to a multiple of four calls. 164 of 336 GoatTracker songs have another period, 62 songs are faster than 12 Hz, 12 SID-Wizard songs swing to one side, and in 11 the depth grows.

## Decision

- `vibrato` gets `period` and `rise` in frames, and `grow` in register units a frame.
- `period` needs `depth_reg` and excludes `rate` and `fade`. The fields of a note are merged into those of the instrument, and the result is validated.
- `rate` keeps its rounding.

## Consequences

- Each vibrato of the four trackers can be written exactly in register units. For the growing one the traces of five songs show it for 71 of 71 notes.
- Two ways to name the speed exist, one musical and one exact.

**Not met yet:** there is no prototype, so the gain in the product is not measured.

## How it is checked

The scenarios of the spec, whose values were calculated from the rules of the trackers, and the frequency registers of the songs.

## Links

[Spec 0007](../specs/0007-exact-vibrato-and-late-slides.md), [spec 0003](../specs/0003-sidsource-1.9.md), [ADR-0022](0022-reasons-for-an-extension.md)
