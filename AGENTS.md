# Rules for coding agents

These rules apply to every language model that works in this repository, also to subagents.

## Read the decision records first

**Before you propose, write or review a change, read all [architecture decision records](doc/adr/README.md): the overview and every file `doc/adr/NNNN-*.md` that is not superseded.** They are short. The summary below does not replace them.

- An accepted record has priority over a request in an issue, a better figure and a faster way. Treat a proposed record the same way until the maintainer decides.
- If a task conflicts with a record, stop before the conflicting part. Name the record and the conflict, and ask the maintainer. Do not work around it, and do not change a record to fit the change.
- Only the maintainer accepts, rejects or supersedes a record.
- When you give work to another agent, tell it to read the records too.
- In the description of a change, answer the questions of [Check a change](doc/adr/README.md#check-a-change).

## The core in short

- SIDSource is a common language for SID songs. A text has one meaning and no tracker-specific part (0001).
- Every conversion goes through the text (0002). Each real song matches by at least 99.5 %, and no loss is silent (0003).
- A person can read every text. Do not unroll a song to reach a match (0004).
- Extend the language only for precision or for a clearly more readable text, with a [spec](doc/specs/README.md) and an accepted record (0022).
- A change that can break a valid score needs a new major version of the language and a demonstrated benefit: more accurate songs, or a clearly simpler language. Weigh it against a workaround, and collect breaking changes instead of raising the major version often. While the npm package is below 1.0.0, do not add a second spelling only to protect an old one (0021).
- Do not loosen a test, a threshold or a measure. State what was not checked.

## Work

Build and test: [doc/development.md](doc/development.md). Layout: [doc/repository-structure.md](doc/repository-structure.md). To raise the match of a tracker conversion, follow [doc/tracker-conversion.md](doc/tracker-conversion.md).
