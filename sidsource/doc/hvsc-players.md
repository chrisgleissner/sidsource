# Which editors and players made the songs in HVSC

This page shows which music editors and playback routines are behind the songs of the High Voltage SID Collection (HVSC). It helps to decide which formats SIDSource should read next.

- GoatTracker 2, SID-Wizard and SID Factory II together made 15.8 % of the collection, but 74.1 % of the songs released since 2020.
- Six older editors made 46.6 %: DMC, Future Composer, Music Assembler, JCH, Soundmonitor and Voicetracker.
- About 83 % of all songs come from editors that are classed as public. This share is an estimate.
- Six song decoders could cover up to 55.7 % of the collection. 90 % would need 91 decoders.

The numbers are from 2026-12-31 and HVSC #86 (61,722 SID files). Percentages are shares of files, not of subtunes, and are rounded.

## Shares

Versions and packed variants of one editor are counted together. "Song file" is the editor's own format, where SIDSource 0.18.1 can read it. By default SIDSource reads every `.sid` file by recording what the player writes to the SID. For three editors, `convert --method decode` and `import` can read the song data instead ([decoded songs](#decoded-songs)).

| Editor or player | Files | Share | Song file |
|---|---:|---:|---|
| DMC (Demo Music Creator) | 10,770 | 17.45 % | |
| GoatTracker 2 | 8,052 | 13.05 % | `.sng` |
| Future Composer | 4,097 | 6.64 % | |
| Music Assembler | 4,043 | 6.55 % | |
| JCH NewPlayer | 3,721 | 6.03 % | some player versions |
| Soundmonitor and Rockmonitor | 3,701 | 6.00 % | |
| Voicetracker | 2,422 | 3.92 % | |
| GoatTracker 1 | 1,388 | 2.25 % | `.sng` |
| SID-Wizard | 1,193 | 1.93 % | `.swm` |
| HardTrack Composer | 1,170 | 1.90 % | |
| Master Composer | 1,078 | 1.75 % | |
| SID Duzz' It (SDI) | 1,027 | 1.66 % | |
| SoedeSoft | 951 | 1.54 % | |
| Digitalizer | 764 | 1.24 % | |
| RoMuzak | 615 | 1.00 % | |
| BASIC programs, no player | 584 | 0.95 % | |
| SID Factory II | 487 | 0.79 % | `.sf2` |
| Game Music Creator | 448 | 0.73 % | |
| X-Ample | 387 | 0.63 % | |
| DefleMask | 333 | 0.54 % | |
| Laxity NewPlayer 21 | 326 | 0.53 % | |
| SongSmith (Loadstar) | 314 | 0.51 % | |
| CheeseCutter 2 | 308 | 0.50 % | `.ct` |
| 615 other players, each below 0.5 % | 12,185 | 19.74 % | |
| Not identified | 1,358 | 2.20 % | |
| **Total** | **61,722** | **100 %** | |

### Decoded songs

These counts were measured on 2027-01-01 with the unreleased version after 0.18.1. "Decoded" means that the decoder read the song data of the tune and its check against the file passed. "Score" means that the importer also made an accepted SIDSource score of it. They do not say how close the score sounds to the tune. The GoatTracker 2 and SID-Wizard rows are random samples; the SID Factory II row is every file of that editor.

| Editor | Files measured | Decoded | Score |
|---|---:|---:|---:|
| GoatTracker 2 | 400 | 341 (85 %) | 301 (75 %) |
| SID-Wizard | 200 | 119 (60 %) | 114 (57 %) |
| SID Factory II | 487 | 389 (80 %) | 341 (70 %) |

## Shares by decade

The decade is that of the release year in the file header. 380 files have no year. "Three trackers" are GoatTracker 2, SID-Wizard and SID Factory II.

| Decade | Files | Three trackers | Largest others |
|---|---:|---:|---|
| 1980s | 13,607 | 0 % | Soundmonitor 24.3 %, Future Composer 17.0 %, Master Composer 7.6 %, BASIC 3.4 %, JCH 3.3 % |
| 1990s | 26,613 | 0 % | DMC 32.6 %, Music Assembler 13.0 %, JCH 8.7 %, Voicetracker 8.5 %, Future Composer 5.4 % |
| 2000s | 7,103 | 12.5 % | DMC 19.3 %, GoatTracker 1 17.3 %, JCH 10.0 %, SDI 5.7 %, HardTrack Composer 3.4 % |
| 2010s | 7,242 | 52.7 % | DMC 7.8 %, SDI 4.8 %, CheeseCutter 3.3 %, Music Assembler 3.1 %, JCH 2.7 % |
| 2020s | 6,777 | 74.1 % | DefleMask 2.7 %, SDI 2.5 %, DMC 2.0 %, SidTracker64 1.7 %, Music Assembler 1.7 % |

## Who could use the tools

| Kind of tool | Files | Share |
|---|---:|---:|
| Public editor or tracker | 51,444 | 83.35 % |
| Private or in-house editor of a composer or group | 3,055 | 4.95 % |
| Playback routine of a programmer or game composer, no known editor | 1,649 | 2.67 % |
| BASIC, samples, speech, routines printed in books | 772 | 1.25 % |
| Kind unknown | 444 | 0.72 % |
| 511 small players, not classified | 3,000 | 4.86 % |
| Not identified | 1,358 | 2.20 % |

The classes rest mostly on the tool names, publishers and years in `sidid.nfo`. Such an entry shows that a tool existed, not that everyone could get it. For 6,272 of the files counted as public, the class also rests on general knowledge that was not checked against a source.

## What song decoders could cover

A decoder reads the original patterns and instruments from the `.sid` file instead of recording the output. The table adds decoders in order of family size. The shares are upper limits: they assume that every file of a family can be decoded, which has not been tested.

| Decoders | Added | Coverage |
|---:|---|---:|
| 1 | DMC | 17.4 % |
| 2 | GoatTracker 2 | 30.5 % |
| 3 | Future Composer | 37.1 % |
| 4 | Music Assembler | 43.7 % |
| 5 | JCH NewPlayer | 49.7 % |
| 6 | Soundmonitor and Rockmonitor | 55.7 % |
| 7 | Voicetracker | 59.6 % |
| 8 | GoatTracker 1 | 61.9 % |
| 9 | SID-Wizard | 63.8 % |
| 13 | HardTrack Composer, Master Composer, SDI, SoedeSoft | 70.7 % |
| 29 | 16 more | 80.2 % |
| 91 | 62 more | 90.0 % |

- One family can have several formats. DMC has version 4 (5,509 files), version 5 (2,285) and 2,981 files without a version signature.
- Voicetracker and Music Assembler share a player, so one decoder may serve both.
- Names, unused patterns and unused instruments may be missing from a packed `.sid` file.

## How the analysis was done

1. **Collection.** HVSC #86, all 61,722 `.sid` files. Every file could be read. Each file counts once, however many subtunes it has.
2. **Identification.** The matcher behind `sidsource sid player` compared the C64 data of each file with the signatures of [SIDId](https://github.com/cadaver/sidid) (`sidid.cfg` of commit 6d8211b). A signature is a pattern of code bytes with gaps. All matches were recorded, and the first one in the order of the signature file names the player.
3. **Families.** Versions and packed variants of one editor were merged by name, for example all DMC versions, or Soundmonitor with Rockmonitor. GoatTracker 1 and 2 are separate. A file that matches Music Assembler and also its Voicetracker sub-signature counts as Voicetracker. This gave 638 families.
4. **Decades.** The decade comes from the first four characters of the `released` field. An unclear last digit, such as `198?`, still gives a decade. The field is the release year of the song, not of the editor.
5. **Kind of tool.** The 127 largest families, which cover 95 % of the identified files, were classified one by one. The sources were the entries in `sidid.nfo` and the number of different authors in the collection: a player used almost only by one author was taken as private unless an entry names a released tool.
6. **Check of the identification.** The code of 30 random files from the 15 largest families was compared with up to 40 other files of each of these families. The comparison counts the sequences of 8 consecutive processor instructions that two files share, without their operands. A second comparison did the same for 300 random unidentified files against 12 files of each of the large families.
7. **Decoder coverage.** The families were sorted by size and their shares added up. BASIC programs and unidentified files were left out.

Not done: no player was disassembled by hand, the CSDb pages were not read, and no decoder was tried for this analysis.

To repeat steps 1 and 2 with your own copy, pass the signature file of SIDId ([details](hvsc.md)):

```bash
sidsource sid player ~/C64Music --sidid ~/tools/sidid/sidid.cfg --all --json > players.jsonl
```

## How reliable the numbers are

- **Two possible families:** 382 files (0.62 %) also match a signature of another family, not counting signatures of sample routines. 185 of them match both CheeseCutter 2 and Laxity NewPlayer 21, whose players are related.
- **Sample check:** for 30 random files of the 15 largest families, the family with the most similar code (step 6 above) was the one that SIDId names. In two of them Music Assembler and Voicetracker were tied or almost tied. The files used for comparison were also labelled by SIDId, so the check is not fully independent.
- **Short signatures:** those of JCH NewPlayer, SID-Wizard, SoedeSoft, Digitalizer and BASIC include patterns of 8 or fewer fixed bytes, which can match by chance. No wrong match was found.
- **Not identified:** 911 of the 1,358 files are from the 1980s. In a random 300 of them, 297 had little code in common with the large families.
