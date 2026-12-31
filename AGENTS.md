# Rules for coding agents

- Read the [architecture decision records](doc/adr/README.md) first and follow them. They have priority over a better figure or a faster way.
- SIDSource is a common language for SID songs. Do not add tracker-specific fields, do not carry data past the text, and do not write unreadable texts to reach a match.
- A larger change starts with a [spec](doc/specs/README.md). A language extension also needs an accepted decision record.
- Do not loosen a test, a threshold or a measure. State what was not checked.
- Build and test: [doc/development.md](doc/development.md). Layout: [doc/repository-structure.md](doc/repository-structure.md).
