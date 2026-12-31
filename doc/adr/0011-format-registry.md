# 0011. Every format is one entry in a registry

Date: 2026-12-31

Topic: Conversion

Status: Proposed

## Context

SIDSource reads and writes many formats. Special cases for single formats in the commands would make the formats behave differently.

## Decision

- A format is defined once: name, file extensions, recognition by content, abilities, reader and writer.
- The commands work on the registry. Code for a single format belongs to its entry, not to a command.
- A format declares its limits, such as voices and SIDs. Losses are typed data with a place, not only text.

## Consequences

- A new format appears in `convert`, `info` and `formats` through its entry.
- The other commands should accept the same formats.

**Not met yet:** several commands, such as `validate`, `render` and `analyze`, do not accept tracker files and give no clear message. `export` still has code for single formats, and `convert` has special cases for MIDI, MusicXML, SID, SIDSource and WAV and a list of tracker pairs that bypass the text.

## How it is checked

The registry tests read, describe and convert through the entries (`convertCli.test.mjs`).

## Links

[Interchange](../../sidsource/doc/interchange.md), [ADR-0002](0002-conversion-through-the-text.md)
