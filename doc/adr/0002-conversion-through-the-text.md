# 0002. Every conversion goes through the text

Date: 2026-12-31

Topic: Product

Status: Accepted

## Context

A direct converter between two trackers can give good results while the text loses most of the song. Its results then say nothing about SIDSource, and every new pair of trackers needs its own converter.

## Decision

- A conversion reads the source into SIDSource text and writes the target from that text alone.
- No converter carries information past the text. This includes a conversion back to the same format.
- A shortcut in the code is allowed only when a test proves that it gives the same bytes as the way through the text.
- A figure that was measured on another path is not published as the quality of SIDSource.

## Consequences

- What the text cannot express is lost in every conversion. Such a gap is closed in the importer, the exporter, the player or, as a last resort, the language ([0005](0005-language-extensions.md)).
- A new tracker needs one importer and one exporter, not one converter for each other tracker.

**Not met yet:** version 0.18.1 converts between GoatTracker and SID-Wizard, and from a tracker format to itself, through an internal project model that bypasses the text. This path has to be replaced.

## How it is checked

The exporter in the test gets only the text, in a separate process or as a string, and never the original file or the model that the importer built.

## Links

[ADR-0001](0001-common-language.md), [ADR-0005](0005-language-extensions.md), [tracker project model](../../sidsource/doc/design/tracker-project.md)
