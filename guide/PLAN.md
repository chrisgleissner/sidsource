# The parts of the User's Guide

Chapters 1 to 17 are `src/NN-*.md`; appendices A to F are `src/aN-*.md`. The index is made by the build.

Each chapter from the second on says what will be heard, shows a listing, explains it, names one thing to change and
ends with "In depth". Listings are files in `scores/`. Chapter 14 describes only what is released.

Generated, never edited by hand: the command reference, the score reference, the instrument library and the note table
(`reference.mjs`), the figures (`figures.mjs`) and the two scores that the tool writes, `scores/14-from-midi.yaml` and
`scores/15-recovered.yaml`. A test fails when one of them no longer matches the tool.

The page (`site/`) publishes the web edition under `guide/` and adds a play button to every listing that compiles as a
score on its own; the standalone web edition has none.

Build: `guide/install-deps.sh`, `npm ci`, `npm run build`, `npm run guide`. Output is in `guide/out/`.
