# 0012. A check passes only with independent evidence

Date: 2026-12-31

Topic: Conversion

Status: Proposed

## Context

An importer and an exporter that share a mistake agree with each other. A comparison that did not run has also found no difference.

## Decision

- A conversion is checked by running both files in the original players of their formats. The code of these checks (`musical`, `register`, `audio`) does not use SIDSource's importers or exporters. Only `binary` uses them, because it converts the output back and compares it with the source file.
- `PASS` means that the comparison ran, covered the stated length and found no difference. `FAIL` has a counterexample. Everything else is `INCONCLUSIVE` with a reason.
- One guarantee is never derived from another. An estimate of what a listener hears is never called identical or lossless.
- Limits are part of the result.

## Consequences

- A missing player, a timeout or a crash never counts as a pass.
- A new tracker format needs a way to run its original player before its conversions can be called verified.

## How it is checked

The tests of the verifier change converted files on purpose and expect a failure (`verifyConversionMutations.test.mjs`).

## Links

[Conversion guarantees](../../sidsource/doc/conversion-guarantees.md) V01 to V08 and V51 to V53, [ADR-0003](0003-fidelity.md), [ADR-0016](0016-neutral-review.md)
