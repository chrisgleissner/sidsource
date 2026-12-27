# Plan of the User's Guide

Written: Welcome and two routes; Setting up; From your tracker to a score; Your first tune; Shaping a sound; Drums.

To write, in this order. Chapters follow the shape of the written ones: what you will hear, a listing, how it works,
one thing to change, In depth.

7. Patterns and songs
8. Arpeggio, vibrato and slides
9. Filter and pulse width
10. Tables
11. Echo, unison and several SIDs
12. Samples
13. Music for games and demos
14. Moving music between editors (only what is released)
15. Looking inside a SID file
16. Tools for collections
17. When something goes wrong

Appendices: command reference; score reference; instrument library; note and frequency table; SID registers;
glossary; index.

When chapters are added, extend the chapter colours and thumb tabs in `latex/preamble.tex`, which hold six.

Build: `guide/install-deps.sh`, `npm ci`, `npm run build`, `npm run guide`. Output is in `guide/out/`.
