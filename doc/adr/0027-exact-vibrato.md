# 0025. A vibrato can name its period and its first rise in frames

Date: 2027-01-01

Topic: Language

Status: Proposed

## Context

`rate` in Hz with a depth in register units plays a period of a multiple of four calls, and ends at 12 Hz. 102 of 240 converted GoatTracker songs have another period, and 42 of 323 decoded ones a faster one. Changing the rounding would change existing scores. The players of four trackers begin a swing at different places: a quarter of the period, one call before it, or at one end. 12 of 117 SID-Wizard songs have a vibrato to one side.

## Decision

- `vibrato` takes `period` in frames instead of `rate`, and is then exact in every even number of calls.
- `vibrato` takes `rise`, the time until the first turn, from 0 to half of the period. The default is a quarter.
- `fade` works with `period`, and its steps add up. It covers vibratos that grow.
- `depth_reg` takes halves.
- `rate` keeps its rounding and its bytes.
- Slides and glides get no `delay`: the current language starts them in the right call.

## Consequences

- A vibrato has two ways to name its speed. They cannot stand together.
- The rule where a swing begins is part of the language and cannot change later. It is a number in the text, so each tracker can say its own.

**Not met yet:** there is no prototype.

## How it is checked

The scenarios of the spec, the compiled bytes of all committed scores, and the match of the songs with and without the fields.

## Links

[Spec 0007](../specs/0007-exact-vibrato-and-late-slides.md), [ADR-0005](0005-language-extensions.md), [ADR-0007](0007-existing-scores.md)
