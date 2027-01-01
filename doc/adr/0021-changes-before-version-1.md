# 0021. The language follows semantic versioning, and a breaking change needs a demonstrated benefit

Date: 2027-01-01

Topic: Language

Status: Accepted

## Context

[ADR-0007](0007-existing-scores.md) and [ADR-0008](0008-language-versions.md) did not allow a new language version to change or remove a form, except in version 2.0. Under these rules an unclear form stays for ever, and a better one gets a second spelling beside it. The language then becomes longer and harder to learn with every version. The package is below version 1.0.0, so its language is not final yet.

The maintainer decided that the language must not become more complicated only for backwards compatibility, as long as the npm package is below version 1.0.0. This record replaces ADR-0007 and ADR-0008. The rules of both that still apply are repeated here.

## Decision

Two version numbers matter: that of the npm package `sidsource`, and that of the language, which stands in the first line of a score.

**The version of the language follows semantic versioning, at every version of the package**

- A change of the rules that makes a valid score invalid, or changes what it plays, is a breaking change. It needs a new major version of the language, for example from 1.9 to 2.0.
- An addition that leaves every valid score as it is needs a new minor version, for example from 1.8 to 1.9.
- The use of a form does not matter for this. A change is breaking even when no known score is affected.
- The version is not raised without need. All changes of a release are collected, so that the version is raised once.

**A breaking change needs a clear, demonstrated benefit**

- Without such a benefit, the language is not broken, at any version of the package.
- The benefit is that songs which were not composed with SIDSource are represented more accurately, or that the language becomes shorter, more consistent or easier to understand. Accuracy counts most.
- Each breaking change is weighed against a workaround that breaks nothing. This applies to small changes in particular, because they can raise the major version for little benefit.
- A breaking change that does not justify a new major version on its own can be collected in a pull request that describes the future breaking changes. They are applied together when the major version is raised.

**While the npm package is below version 1.0.0**

- Backwards compatibility alone is no reason to make the language more complicated. A breaking change with the benefit described above is preferred to that.
- No second spelling, exception or option is added only to protect the meaning of an old form.

**From version 1.0.0 of the npm package on**

- Changes of the language are backwards compatible. Only a new major version of the language may break scores.

**Always**

- Every score starts with `sidsource: <version>`.
- A score is never read with a different meaning in silence. It is read by the rules of its own version, or refused with a message.
- An addition to the language does not change the compiled bytes of a score that does not use it. A new field has a default that gives the previous behaviour.
- A release reads the current language version. It may read older ones, as long as the language and its specification do not become more complicated by it. Retiring a version is a breaking release of the package. Its notes name the last release that reads the version.
- A correction of a defect, where the player did not do what the specification says, is not a change of the language and does not raise its version. It may change the output of the scores that it affects. The changelog says which scores change and why.

## Consequences

- The language can be cleaned up before version 1.0.0 of the package, but the major version is raised rarely. Release 1.0.0 is a promise to composers that their scores stay valid within a major version of the language.
- The owner of an old score may have to change it for a new major version, or install the older release that reads it.
- The compiler does not carry the rules of every old version.
- [ADR-0006](0006-no-register-lists.md) keeps some exceptions because existing scores keep their output. That reason now holds only within a major version of the language.
- Where an accepted record links to ADR-0007 or ADR-0008, this record applies.

## How it is checked

- Each breaking change is listed in a spec with the old form, the new form, the benefit with its figures, the workaround that was considered, and the number of scores that use the form.
- The scores in the tests and the examples are compiled before and after a change, as PRG, SID and game build. Every difference is explained. For a breaking change, every difference in the register writes is explained.
- `sidSourceExampleHashes.test.mjs` compares the compiled examples with stored hashes. `sidSourceVersion.test.mjs` checks which versions are read.

## Links

Replaces [ADR-0007](0007-existing-scores.md) and [ADR-0008](0008-language-versions.md). [ADR-0022](0022-reasons-for-an-extension.md), [versions and compatibility](../../sidsource/data/sound/sidsource.md#versions-and-compatibility), [releases](../development.md#releases), [changelog](../../sidsource/CHANGELOG.md)
