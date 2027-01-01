# 0015. Commands can be used in scripts

Date: 2026-12-31

Topic: Tools

Status: Accepted

## Context

SIDSource is used by people, build scripts and coding agents. A script has to tell a failed check from a broken input without reading text.

## Decision

- Each kind of failure has its own exit code. Exit code 1 only means that a check ran and failed.
- When data goes to standard output, messages go to standard error.
- `--json` gives the result or the error as data. The library gives the same results as the command line.

## Consequences

- A new command uses the existing categories of errors.
- A changed exit code is a breaking change.

## How it is checked

`cli.test.mjs` checks the exit codes and that they differ from a failed check.

## Links

[Command line](../../sidsource/doc/command-line.md), [library](../../sidsource/doc/library.md)
