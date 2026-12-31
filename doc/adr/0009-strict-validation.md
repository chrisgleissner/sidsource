# 0009. An invalid score is refused, never guessed

Date: 2026-12-31

Topic: Language

Status: Accepted

## Context

A misspelled field that is ignored changes the music without a message. The composer then searches for the mistake by ear.

## Decision

- An unknown field, a wrong type and a value outside its range are errors. The message names the place and what is allowed.
- The JSON schema and the parser accept the same fields.
- Every score that SIDSource writes passes the same check. A tool that cannot produce a valid score reports an error and returns no score.

## Consequences

- A new field has to be added to the parser, the schema and the specification together.
- A score with a field of a newer version fails in an older release instead of playing differently.

**Not met yet:** the schema and the parser accept scores that the compiler refuses, for example a table with a pitch above the playable range; the message then names the first note and not the table. Some GTUltra imports write a vibrato rate above the allowed range, and some reconstructions stop with an internal error because of an invalid table.

## How it is checked

`sidSourceVersion.test.mjs` compares the fields of the schema and the parser at the top level, in a voice and in an instrument. Player options, tables, steps and groove entries are not compared yet. The examples of the specification are checked against both.

## Links

[Authoring rules](../../sidsource/data/sound/sidsource.md#authoring-rules), [ADR-0005](0005-language-extensions.md)
