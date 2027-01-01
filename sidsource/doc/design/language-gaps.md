# What the language needs for an exact match with the trackers

State: 2027-01-01, SIDSource 1.8. For everybody who decides about the language or builds an extension.

## Summary

- **Two extensions are justified by songs and are specified:** `tables_end` and `tempo.pitch_moves`. In a model of 288 GoatTracker songs they raise the number that can reach 99.5 % by sound and registers from 6 to 117.
- **Neither is accepted.** In SIDSource's own player 0 of 68 converted songs reach 99.5 % with or without them, because other differences remain. [Conditions](#when-an-extension-is-accepted) says what has to be shown first.
- **Four smaller gaps** have a number of songs, but no prototype yet: the vibrato period, a filter table that goes on, glides of more than 255 calls, and the copyright line.
- **FM sound** is a separate part with its own demand: 17 of 61,722 files of HVSC #86. There is a draft, no prototype.
- **The extensions are not enough for every song.** 171 of the 288 songs stay below 99.5 % in the model. For 168 of them the reason is a pause of GoatTracker's pulse tables once in each pattern. It is described here, and it is not proposed for the language.
- No part of this page is in the language. The schema, the parser and the player are unchanged.

| No. | Gap | Songs that need it | Proposed text | State |
| --- | --- | --- | --- | --- |
| 1 | Tables go on after the gate closes | 245 of 288 | `tables_end: next_attack` | [spec 0001](../../../doc/specs/0001-tables-until-the-next-attack.md), prototype |
| 2 | The pitch rests in the first call of a row | 117 instead of 65 of 288 pass with it | `pitch_moves: between_rows` | [spec 0002](../../../doc/specs/0002-pitch-rests-on-the-row.md), prototype |
| 3 | Vibrato period of any number of calls | 102 of 240 | no new field, more precision | not built |
| 4 | Filter table that starts from the present values | 47 of 240 | `continue: true`, as for the pulse table | check existing constructs first |
| 5 | Glide of more than 255 calls | 13 of 337 and 1 of 240 | no new field, wider range | not built |
| 6 | Copyright line | 231 of 231 | to be decided | no effect on the sound |
| 7 | FM sound | 17 of 61,722 files | draft below | no prototype |

The samples differ: 288 songs were compared in an exact model of the GoatTracker 2 player, 240 songs were converted to text (231 gave one), and 337 are large texts of an earlier prototype. A song can need several rows of the table.

## When an extension is accepted

All points of [ADR-0005](../../../doc/adr/0005-language-extensions.md), and in particular:

1. The remaining differences between the model and SIDSource's own player are corrected first. In 68 songs the first cause with both extensions is the frequency in 42, the filter in 31, the pulse width in 27 and the envelope in 22. A song can count more than once.
2. Then the songs are measured again with and without the extension, in SIDSource's own player. The extension has to bring songs over 99.5 %. A gain in the model alone is not enough.
3. All committed scores compile to the same bytes ([ADR-0007](../../../doc/adr/0007-existing-scores.md)).
4. The neutral reviewer agrees ([ADR-0016](../../../doc/adr/0016-neutral-review.md)). Then the record gets the status Accepted, and schema, specification, `language-fields.json`, parser, player, importers, exporters and tests change in one pull request.

## 1. Tables until the next attack

```yaml
instruments:
  lead: { pulsetable: [{ set: 512 }, { add: 16, frames: 30 }], tables_end: next_attack }   # default: release
```

- **Meaning.** With `next_attack` the wavetable and the pulse table of a note go on after its release and through the hard restart, with the gate closed, until the next attack of the voice. The field belongs to the instrument whose tables run.
- **Need.** The players of GoatTracker 2, SID-Wizard, SID Factory II and CheeseCutter all do this after a release, and for the wavetable also in the restart ([measured](meaning.md)).
- **Why existing text is not enough.** A tie before every note gives the same sound, but the texts grow by a median factor of 1.9.
- **Cost.** 90 bytes. 225 cycles for each call in the mean.

Open before it is accepted:

- `hard_restart.wave` together with `tables_end: next_attack` has no meaning yet.
- SID-Wizard and SID Factory II stop the pulse table in the restart and continue it after a release. This still needs the tie.
- CheeseCutter moves its pulse table in the second of the two restart calls only. The field does not say that.

## 2. The pitch rests in the first call of a row

```yaml
tempo: { frames: [6], row: 0.25, pitch_moves: between_rows }   # default: every_call
```

- **Meaning.** Vibrato, slides and glides stand still in the first call of each row. Their delay and duration count only the calls that move. Pulse tables, wavetables and the filter are not affected.
- **Need.** ProTracker, FastTracker 2, Impulse Tracker and Scream Tracker 3 modules and GoatTracker 1 and 2 move the pitch this way. GoatTracker 1 and 2 have 9,436 files in HVSC. The module trackers were read in source code and not measured.
- **Why existing text is not enough.** `vibrato`, `slide` and `portamento` have no steps, so a pause cannot be written. Today an importer writes the mean speed, which is right at the end of a row and wrong inside it.
- **It depends on number 1.** Without `tables_end` only 16 of 288 songs pass in the model.
- **Cost.** 76 bytes. 68 cycles for each call in the mean.

Open before it is accepted:

- Rows of irregular length: 84 of the 288 songs have them, and 38 of the 117 that pass. The prototype counts the rows of the grid of the song only.
- Three of the 68 songs get 2 to 5 points worse than with number 1 alone. The reason is not known.
- No MOD, XM, S3M or IT file was measured with the field.

## Number of songs in the model

"Pass" is 99.5 % by sound and by registers. "No clear difference" means no clear difference in 99.5 % of the time.

| What the text can say | pass | no clear difference |
| --- | --- | --- |
| today | 6 | 42 |
| number 1 | 50 | 124 |
| number 1, and the importer writes pulse sweeps as steps with their pauses | 65 | 136 |
| number 2 and pulse sweeps as steps, without number 1 | 16 | 66 |
| **numbers 1 and 2, pulse sweeps as steps** | **117** | **262** |

## Smaller gaps

The song numbers come from the conversion of 240 GoatTracker songs. None of these gaps has a measured gain yet. Each that needs a new value also needs a spec of its own.

### 3. Vibrato period

The player rounds the period of a `vibrato` with `depth_reg` to a multiple of four calls. Measured with SIDSource 1.8 at 50 calls a second: a `rate` for periods of 7, 8 and 9 calls gives 8 calls each time, and a `rate` for 10 and for 12 calls gives 12. GoatTracker's periods are even numbers of calls, so every second one is missed. Wanted: every even period is played exactly. `rate` can already name it, so this is precision of the player and not a new field. Existing scores must keep their bytes, so the player needs a second path that is chosen only where the rounding is audible and the score asks for it. How a score asks for it is open.

### 4. Filter table that goes on

A filter table of a new note can start from the cutoff and mode that are present. The pulse table has `continue: true` for this; the filter table refuses the word (`unknown field`). The importer can also give the instrument a variant with the values, where they are known. Wanted: measure first how many of the 47 songs the variant leaves over, and how much longer the texts get. Only if songs remain: the same word as for the pulse table.

### 5. Long glides

The compiler refuses a glide of more than 255 calls (`the player counts at most 255`), and the song gives no text. Wanted: a longer range. It costs a second counter byte for each voice that uses one.

### 6. Copyright line

Most tracker files have a line for the year and the publisher. The text has no field for it, and the conversion reports it as a loss. It has no effect on the sound. A field for it needs no player code.

## 7. FM sound

The SFX Sound Expander adds an FM chip (YM3526 or YM3812). SIDSource plays and lists the FM part of a SID file, but the language addresses SID voices only. In the first 30 s of the 17 files:

| Use | Files of 17 |
| --- | --- |
| Notes, on 3 to 9 channels with 4 to 28 instruments | 14 |
| Samples, by fast changes of the frequency | 3 |
| Level changed in a held note | 5 |
| Pitch changed in a held note, without the sample files | 4 |
| Other operator registers changed in a held note | 3 |
| Waveforms that only the YM3812 has | 5 |
| Rhythm mode switched on; drum hits | 2; 1 |

The smallest construct covers the 14 files with notes. This is a draft to show its size. The names are not decided:

```yaml
fm: { chip: ym3812 }                  # or ym3526; also the depth of tremolo and vibrato
fm_instruments:
  bell:
    connection: fm                    # or additive
    feedback: 3                       # 0..7
    modulator: { multiple: 2, level: 20, adsr: [15, 4, 2, 6], waveform: 0 }
    carrier: { multiple: 1, level: 0, adsr: [15, 3, 1, 7], waveform: 0 }
voices:
  - { id: fm1, instrument: bell }     # fm1 to fm9, with patterns and order lists as for other voices
```

Each operator also needs key scale level, key scale rate, and switches for tremolo, vibrato and a sustained envelope. A step needs a level and a pitch offset. Not in this construct: samples (3 files), rhythm mode (1 file with drum hits) and changes of other operator registers in a note (3 files).

Before a spec can be proposed: a prototype, the comparison of its register writes with the 14 files, and a comparison with hardware or VICE. The emulator has no trace of FM writes yet.

## Not proposed for the language

These differences are real. A conversion has to name them, and a later reader should not have to find them again.

- **Pause of the pulse table in each row.** GoatTracker with its default options leaves out the call that reads the next row, mostly two calls before the row starts. Only this family of players does it. Existing steps can write it (`{ add: 16, frames: 5 }, { add: 0 }`), at a median of 154 steps instead of 36. Three of 62 texts pass the limit of 255 steps.
- **Pause of the pulse table in each pattern.** GoatTracker's pulse table also rests in the first call of the last row of every pattern. A construct for it would make the sound depend on where a pattern ends. This alone keeps 168 of 288 songs below 99.5 % by sound, 160 of them with the default options. In 262 of the 288 songs no clear difference remains in 99.5 % of the time. This conflicts with the limit of [ADR-0003](../../../doc/adr/0003-fidelity.md), and the owner of the project decides about it.
- **Pause in the call that reads an event.** DMC, Music Assembler and Future Composer rest there, for the pitch and the pulse width. No importer reads these formats yet. When one does, the number of songs has to be measured.
- **Free register writes.** [ADR-0006](../../../doc/adr/0006-no-register-lists.md) excludes lists of writes. In a first sample of 24 demanding tunes, 4 need more than one value for a register in one player call. They play samples or change registers within a call. The three tunes with two SIDs and 400 calls a second that failed do not need it: their limit is the speed of SIDSource's player.

## Gaps that need no extension

They look like gaps of the language, but the language is sufficient. They belong to the program:

- **Filter on, no voice routed** (51 of 240 songs). `route: []` says it. SIDSource 1.8 plays it with the mode and the cutoff set and no voice in the filter, checked by a register trace.
- **Order lists for each song.** The language has `songs[].tracks`. The internal model of the text form holds one song with order lists only, so tracker files with several subtunes cannot be held yet.
- **Variants of an instrument.** The text form writes each variant as a full copy, so a change of the instrument misses its variants.
- **Relative table step above the highest frequency** (up to 25 of 337 texts). An importer can write the step with `reg`.
- **Very fast tunes.** At 400 to 785 calls a second the player needs too many cycles.

## How it was measured

- **Model:** an exact model of the GoatTracker 2 player. Each of the 288 songs was compared with itself, with one difference at a time. First subtune, 3,000 frames or up to 9,000 calls.
- **Own player:** 68 songs, 60 s, first subtune, converted with the prototype and played by SIDSource.
- **Other players:** register traces of HVSC tunes, 50 s each, and source code. The method reports about 4 % false pauses.
- **Not checked:** listening tests, hardware, other subtunes, anything after 60 s, and songs of other trackers in the model.

The prototype with its tests is the branch `audit/lang` ([pull request 146](https://github.com/chrisgleissner/sidsource/pull/146)). It is not meant to be merged.
