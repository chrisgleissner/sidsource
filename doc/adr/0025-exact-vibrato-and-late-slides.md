# 0025. A vibrato can name its period in frames and its direction, and a slide can start later

Date: 2027-01-01

Topic: Language

Status: Proposed

## Context

`rate` in Hz with a depth in register units plays a period of a multiple of four calls, and ends at 12 Hz. 102 of 240 converted GoatTracker songs have another period, and 42 of 323 decoded ones a faster one. Changing the rounding would change existing scores. 12 of 117 SID-Wizard songs have a vibrato to one side, 11 one that grows without end. In 30 and 26 of 240 songs a slide or a glide starts one call later.

## Decision

- `vibrato` takes `period` in frames instead of `rate`, and is then exact in every even number of calls.
- `vibrato` takes `direction` (`both`, `up`, `down`) and `grow`.
- `slide` and `portamento` with `add` take `delay`, as `vibrato` does.
- `rate` keeps its rounding and its bytes.

## Consequences

- A vibrato has two ways to name its speed. They cannot stand together.
- The rule where a swing begins is part of the language and cannot change later.

**Not met yet:** there is no prototype. `direction` and `grow` have demand from one tracker each, and the others were not counted.

## How it is checked

The scenarios of the spec, the compiled bytes of all committed scores, and the match of the songs with and without the fields.

## Links

[Spec 0007](../specs/0007-exact-vibrato-and-late-slides.md), [ADR-0005](0005-language-extensions.md), [ADR-0007](0007-existing-scores.md)
