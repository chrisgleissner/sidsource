# 0021. The language follows semantic versioning, and may break scores to become simpler before version 1.0.0 of the package

Date: 2027-01-01

Topic: Language

Status: Accepted

## Context

[ADR-0007](0007-existing-scores.md) and [ADR-0008](0008-language-versions.md) did not allow a new language version to change or remove a form, except in version 2.0. Under these rules an unclear form stays for ever, and a better one gets a second spelling beside it. The language then becomes longer and harder to learn with every version. The package is below version 1.0.0, so its language is not final yet.

The maintainer decided that the language must not become more complicated only for backwards compatibility, as long as the npm package is below version 1.0.0. This record replaces ADR-0007 and ADR-0008. The rules of both that still apply are repeated here.

## Decision

Two version numbers matter: that of the npm package `sidsource`, and that of the language, which stands in the first line of a score.

**The version of the language follows semantic versioning, at every version of the package**

- A change that makes a valid score invalid, or changes what it plays, is a breaking change. It needs a new major version of the language, for example from 1.9 to 2.0.
- An addition that leaves every valid score as it is needs a new minor version, for example from 1.8 to 1.9.
- The use of a form does not matter for this. A change is breaking even when no known score is affected.
- The version is raised only for a release, and once for all changes in it. Breaking changes are collected in one major version.

**While the npm package is below version 1.0.0**

- A breaking change is welcome when the language becomes shorter, more consistent or easier to understand. A matter of taste is no reason.
- No second spelling, exception or option is added only to protect the meaning of an old form.
- A new major version needs a gain that a composer notices. If only small or doubtful breaks are left, they are dropped, and the additions become a minor version.

**From version 1.0.0 of the npm package on**

- Changes of the language are backwards compatible. Only a new major version of the language may break scores.

**Always**

- Every score starts with `sidsource: <version>`.
- A score is never read with a different meaning in silence. It is read by the rules of its own version, or refused with a message.
- A form that was changed or removed gives a message that names the new one.
- A release that changes or removes forms can convert older scores. A converted score plays the same registers. A place where that is not possible is named.
- A release reads the current language version. It may read older ones, as long as the language and its specification do not become more complicated by it. Retiring a version is a breaking release of the package. Its notes name the last release that reads the version.
- Within one language version a score keeps its output. A correction of a defect, where the player did not do what the specification says, may change the scores that it affects. It does not change the version of the language. The changelog says which scores change and why.

## Consequences

- The language can be cleaned up before version 1.0.0 of the package. Release 1.0.0 is a promise to composers that their scores stay valid within a major version of the language.
- Composers may have to convert their scores for a new language version.
- The compiler does not carry the rules of every old version.
- Forms that were kept only for existing scores, such as the exceptions in [ADR-0006](0006-no-register-lists.md), can be replaced in a new major version of the language.

**Not met yet:** there is no command that converts a score to a newer language version. It comes with the first version that changes or removes a form.

## How it is checked

- Each breaking change is listed in a spec with the old form, the new form, the gain and the number of scores that use it.
- The scores in the tests and the examples are compiled before and after a change, as PRG, SID and game build. Every difference is explained. For a breaking change, the converted scores are compared call by call with the old ones.
- `sidSourceExampleHashes.test.mjs` compares the compiled examples with stored hashes. `sidSourceVersion.test.mjs` checks which versions are read.

## Links

Replaces [ADR-0007](0007-existing-scores.md) and [ADR-0008](0008-language-versions.md). [ADR-0022](0022-reasons-for-an-extension.md), [versions and compatibility](../../sidsource/data/sound/sidsource.md#versions-and-compatibility), [releases](../development.md#releases), [changelog](../../sidsource/CHANGELOG.md)
