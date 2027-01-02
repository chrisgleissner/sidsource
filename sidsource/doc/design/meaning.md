# The meaning of a score and the players of the trackers

For developers of importers and exporters. The meaning of a score is defined by
[When things happen](../../data/sound/sidsource.md#when-things-happen) in the language specification. This page compares it
with the players of GoatTracker 2, SID-Wizard 1.9, SID Factory II (driver 11) and CheeseCutter 2 (player 4). An importer
translates from a column of its tracker into the first column, and an exporter translates back. The text never says which
tracker a song came from. What the language cannot say yet is in [language gaps](language-gaps.md).

## Table

Call 0 is the call in which the gate opens. `+1` means one call later. Rows marked M were measured, see
[How it was measured](#how-it-was-measured). The other rows come from the source code of the players and from the
[tracker project model](tracker-project.md).

| Subject | | SIDSource | GoatTracker | SID-Wizard | SID Factory II | CheeseCutter |
| --- | --- | --- | --- | --- | --- | --- |
| Gate on, ADSR | M | 0 | 0 | 0 | 0 | 0 |
| Pitch of the note | M | 0 | +1; call 0 keeps the old pitch | +1; can differ from the final value by a few units for one or two calls | +1 | +1 |
| First wavetable step | M | 0 | +1; call 0 plays the first waveform of the instrument | +1; the same | +1; call 0 has the gate and no waveform | +1; call 0 plays the first waveform of the instrument |
| First pulse step | M | 0 | +1 | +1 | +1 | +1 |
| First filter step | M | 0 | +1 | +1; the routing changes in call 0 | +1 | 0 |
| First `add` step after a `set` of one call | M | the next call | the next call | the next call | the next call | pulse: the next call; filter: one call later |
| Rest or release command | M | gate off in the first call of the entry | gate off before the row, by the gate timer | in the row | in the row | in the row |
| Release before a note | M | `gate_off` frames before the end of the note | gate timer, up to 63 calls | none besides the restart | none besides the restart | none besides the restart |
| Hard restart | M | `frames` calls before the attack, any ADSR | 1 to 63 calls, one ADSR for the song, can keep the gate | 0 to 2 calls, gate always off | 2 calls, gate off | 2 calls, gate off |
| **Hard restart: filter table** | M | goes on | goes on | table of the same voice stands still in the two calls and in call 0; the filter keeps its value, routing and mode | goes on; stands still in call 0 | goes on until the attack |
| **Hard restart: pulse table** | M | stands still | goes on, without the call that reads a row and call 0 | stands still in the two calls and in call 0 | stands still in the two calls and in call 0 | goes on in the second of the two calls only |
| Hard restart: wavetable | M | holds the step that is due in its first call | goes on | goes on | goes on | goes on |
| Hard restart: slide, vibrato | M | go on | a slide goes on when its command is in the row; vibrato not measured | stand still | stand still | go on in the second of the two calls only |
| **Restart of another voice: filter** | M | goes on | goes on | goes on | goes on | goes on |
| After a release: filter table | M | goes on | goes on | goes on | goes on | goes on |
| After a release: pulse table | M | stands still; with `reset: false` or `alternate` it goes on | goes on | goes on | goes on | goes on |
| After a release: wavetable | M | holds the step that is due | goes on | goes on | goes on | goes on |
| Note without a filter table on the voice that drives the filter | M | a table that has named `route` goes on; another one ends, and the filter is off | table goes on, voice stays routed | the table stops, the filter keeps its value, the voice is not routed | table goes on, voice stays routed | table goes on, voice stays routed |
| Two voices with filter tables | M | the table that started last; when its note is released, a note that is still held takes the filter back | the table that started last, also after the release | not measured | as GoatTracker | as GoatTracker |
| `filter.owner` | | the filter holds its value from the release or restart to the next attack | no such setting | no such setting | no such setting | no such setting |
| Slide on the row of a note: first moved pitch | M | +1 | +2 | +2 | +1, the first value of the pitch | +1, the first value of the pitch |
| Slide on a row without a note: first moved pitch, counted from the call in which a note of that row would open the gate | M | +1 | +1 | 0 | +1 | +1 |
| Slide: calls that move | M | every call | not the call that reads a row | every call | every call | every call |
| Slide unit | | register units | register units or a part of a semitone | steps of an exponential table | register units | register units |
| Vibrato | M | stays on the note for `delay` calls, then half a swing up; the note itself is the first value | the first value is the note; not in the call that reads a row | own shapes; the first value is the note | half a swing up; the first value is moved already | half a swing up; the first value is moved already |
| Pulse sweep | M | every call | not in the call that reads a row | every call | every call | every call; widths in steps of 16 |
| End of a slide | M | the next attack | the end of its row | the next note | the next note | the next note or a stop command |
| Tempo change | | grid of the song, section or voice | any row, all voices or one | any row, by a program | any row, by a program | any row, all voices |
| Order of the writes in a call | M | voices 1, 2, 3, filter | filter, voices 1, 2, 3 | voices 3, 2, 1, filter | voices 3, 2, 1, filter | voices 3, 2, 1, filter |
| Cycles from the writes of one voice to those of the next | M | 48 to 80, or `write_gap` | 110 to 320, half of the songs 200 to 250; 98 from voice 3 to 1 when the player copies all registers at once | not measured | not measured | not measured |

## What follows from it

- No player switches the filter off in a hard restart or at a release. SIDSource did until 0.18.1 when no
  other voice or `filter_env` had the filter. All voices of the SID then lost cutoff, resonance, mode and routing.
- In all four trackers the wavetable and the pulse table go on after a release. In SIDSource they stop. An importer has to
  account for it where a release tail is heard, for example in an arpeggio: where a table still moves, it writes
  `{ note: "~", set: { gate: false } }` instead of a rest. That entry closes the gate and the tables go on. Where no table
  moves, a rest is right. No entry makes the tables go on in the calls of a hard restart.
- When the note that drives the filter is released, SIDSource gives the filter back to an older note that is still held, or
  to `filter_env`. The measured trackers go on with the table that started last.
- In all four trackers the filter stays on when the voice that drives it plays a note without a filter program. In SIDSource
  it does so when the table names `route`. An importer writes `route` for a filter that belongs to channels.

`lift` (`src/interchange/text/lift.ts`) is this translation for a tracker project. It reads the column of the tracker from
`src/interchange/text/rules.ts` and lists what the language cannot say as losses. So far only the column of GoatTracker 2
is there, and no command uses it yet.

An attack that the envelope counter misses begins 32768 cycles late, which is in the next call. The level at the end of that
call then depends on where in its call the voice opened the gate: 460 cycles are 14 steps of an attack of 1. `lift` therefore
writes `write_gap: 230` for the GoatTracker player, which calculates and writes one voice after the other. The value is the
time that the player needs for a voice and the same for all songs. It does not reproduce the time of the single writes,
which changes in GoatTracker from call to call.

## How it was measured

Small songs of one to two voices with 6 calls a row, written by the encoders in `test/corpus/encoders`, were played by the
editors' own players as in the corpus tests (`play` in `test/corpus/check.mjs`). GoatTracker played the file that `gt2reloc`
packs, with its default options. The registers after each call were read, and for the last row of the table the order of the
writes. The songs were: notes, a rest and a note with a pulse and a filter sweep, with and without hard restart; a held
filtered note beside a voice with restarts; a filtered note followed by one without a filter program; two voices with
filter programs; a slide, a vibrato and a wavetable that changes the waveform in each call. SIDSource's column is checked by
`test/meaning`.

The cycles between the voices come from 156 real songs: the median of the place of each voice over all calls of the song. Of
the 135 songs whose player writes one voice after the other, 90 have a median of 229 cycles and 45 others, which were looked
at only after the rule was made, one of 223.

Not measured: other drivers of SID Factory II, more than one call per frame, two SIDs, other sizes of the gate timer than 2,
and the behaviour of a wavetable that changes the pitch.
