# 0014. SIDSource works offline and without other programs

Date: 2026-12-31

Topic: Tools

Status: Accepted

## Context

A score that loads parts from the network can change its meaning or stop compiling. A tool that needs a compiler or a native add-on is hard to install.

## Decision

- Compiling, converting, rendering to a file and `live`, which plays in the browser, need only Node.js and the npm dependencies. There is no native add-on.
- `play` and `watch` hand the sound to an audio program of the system.
- A score imports libraries from local files, never from a URL. An import can state a version range and a SHA-256.
- The network is used only to reach an Ultimate device that the user names. The live player listens only on the local machine.
- Other programs, such as an emulator or a tracker's own player, are optional and add checks or outputs.

## Consequences

- Emulation comes as WebAssembly.
- A check that needs a missing program reports this and is not counted as passed.

## How it is checked

`imports.test.mjs` checks that the entry points of the command line and the operations behind them use no network module. Other modules are not covered by this test. `sidsource14Libs.test.mjs` compiles a bundle offline.

## Links

[Asset libraries](../../sidsource/data/sound/sidsource.md#asset-libraries), [live design](../../sidsource/doc/design/live.md), [ADR-0012](0012-independent-evidence.md)
