# Status and limitations

The npm package `sidsource` starts at version 0.18.0; earlier releases were published as `sidwave`. Before 1.0.0, a minor version may contain breaking changes. See the [changelog](../CHANGELOG.md).

## Reconstruction and verification

- Reconstruction of SID tunes is approximate. 0 of 24 development tunes are reproduced exactly. In the committed [development report](../data/reconstruct/dev-report.md), 3 of the recovered scores need `cpu: turbo`, and every tune was compared over its first 10 seconds only, because none matched in that window. Held-out tunes have not been run.
- The A1 audio comparison is approximate. On held-out tunes it accepted 15.3 % of material defects and rejected 22.2 % of benign changes ([limitations](../data/verify/a1-limitations.md)).

## Conversion

- A packed `.sid` or `.prg` is decoded, only on request (`--method decode`), and only for GoatTracker 2.65 to 2.77 players with one SID, for the SID Factory II driver builds that SIDSource lists, and for SID-Wizard 1.6 to 1.9 players with one to three SIDs (not releases 1.2 and 1.4, 4SID players or builds with no published source). Other tunes are traced, which is approximate ([packed tunes](interchange.md#packed-tunes-sid-and-prg)).
- SID Factory II import covers drivers 11 to 16 and export driver 11; NP20 is refused. Playback fidelity is partial for driver 11: over its 54 example songs, the median note agreement with the original driver is 0.854 for import and 0.904 for export ([measurements](interchange.md)).
- JCH NewPlayer 20.G import is approximate: the filter and most commands are not imported.
- CheeseCutter and SID Factory II export need a driver file that you supply.
- The Furnace export is tested in Furnace with one example score only: CI loads the module and renders it, and does not compare the sound with the score.

## FM chip (SFX Sound Expander, FM-YAM)

- A score holds no FM voices. Reconstruction and every conversion lose the FM part and say so; `analyze` lists the FM notes. See [analysis.md](analysis.md#tunes-that-use-the-fm-chip).
- The FM writes are captured without the FM chip installed, so a tune that depends on the chip's timers or status register can be read wrongly.
- A tune without the header flag is detected from its writes in the first 5 seconds or from a store to $DF50 in its data.
- A channel whose F-number is rewritten many times per millisecond plays samples. It is listed as a sample stream and gives no notes.
- The pitch of an FM note is derived from the F-number and the operator multiples. Sounds with a strong or weak modulator can be heard an octave or more apart from it.

## Playback and development tools

- `sidsource play --target u64` has not been tested on hardware.
- The local playback target and `sidsource live` do not play digi samples or the Ultimate Audio sampler.
- `sidsource live` plays through `paplay` or a page in a browser.
- The KickAssembler include is not verified: the test that assembles it needs a KickAssembler installation and is skipped in CI.
- The test suite runs on Linux only. On macOS and Windows, CI runs the first commands of the documentation and `sidsource live`, and tests the standalone archives.

## Language

- SID voices have no per-note velocity (sampler voices take `vol` and `pan` per note). There are no arbitrary memory or register writes; a score writes a limited set of SID registers directly (`player.init`, `player.start`, `global_table`, the wavetable step `reg`).
- A SID file for more than three SIDs uses version 5, which a player must know. CIA2 digis need an RSID file or the PRG.
- No human listening sign-off exists for the examples, and some hardware comparisons are open (for example `stereo_echo`).
