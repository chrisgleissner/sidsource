# 0021. SIDSource 1.9 adds the constructs that tracker songs need, and a release reads three versions

Date: 2027-01-01

Topic: Language

Status: Proposed

## Context

The gaps of SIDSource 1.8 were found one by one in several reports. Extensions that are designed one by one get different words and orders. ADR-0008 lets a release read the current version and the one before it. The importers write 1.7, and 1.9 would end it at once.

## Decision

- All additions belong to `sidsource: 1.9`. A field of 1.9 in an older score is an error that names the version.
- Spec 0003 defines the shared words, units, the order of a call and the combinations. The other specs of 1.9 follow it.
- This release line reads 1.7, 1.8 and 1.9. It is an exception to the rule of ADR-0008 that a release reads one older version. That version 1.7 ends stays a separate decision.
- A song has the text field `copyright`, which goes into the SID file.
- Every length in beats can be written as a fraction (`1/12`).
- FM voices ([ADR-0028](0028-fm-voices.md)) do not hold up 1.9.

## Consequences

- Three versions have to be tested instead of two.
- A version behind 1.9 cannot be written as the number 1.10, because YAML reads it as 1.1. It needs quotes, or it is 2.0.
- Each part of 1.9 has its own record, so the maintainer can refuse one without the others.

**Not met yet:** nothing of the version is built. The parts 0004 to 0009 have no prototype and no measured gain, which ADR-0005 asks for.

## How it is checked

All committed scores compile to the same bytes, as they are and with 1.9 in the first line. Each numbered combination of the spec has a test.

## Links

[Spec 0003](../specs/0003-sidsource-1.9.md), [ADR-0005](0005-language-extensions.md), [ADR-0007](0007-existing-scores.md), [ADR-0008](0008-language-versions.md)
