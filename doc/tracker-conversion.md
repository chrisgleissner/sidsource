# Raise the fidelity of a tracker conversion

This is the procedure for a tracker whose songs do not yet match as ADR [0003](adr/0003-fidelity.md) requires. It collects what worked for GoatTracker and CheeseCutter. Follow the steps in their order; the first three find the cause, and most of the time goes to waste without them.

## 1. Use one neutral converter

- A format supplies its song model (`sidsource/src/interchange/project/`) and its timing rules (`sidsource/src/interchange/text/rules.ts`). `lift` turns both into the text, and the text alone goes on from there ([0002](adr/0002-conversion-through-the-text.md)).
- A timing rule describes a behaviour, for example "the gate closes one call after the row is read". Its name and its meaning fit any player.
- `lift`, the language, the compiler and the player never ask which tracker a song comes from. No rule serves a single song.

## 2. Check the measurement before the conversion

- Make sure that both sides play. A song at or near 0 % is first a suspect of the measurement: the emulator may stop at a timer, a memory bank or an interrupt that it does not model. Look at the number of calls that were played and at the failure message.
- Compare the whole song or at least a minute of it, through the public conversion, with the original player and not with a copy of its behaviour.
- Count a call only when every audible voice is right: waveform, pitch, pulse width, envelope level, filter and volume. The share of equal register values alone is much higher and says little about what a listener hears.

## 3. Read the source of the original player

Write down, for one row and one note:

- the call in which the row is read, the gate closes, the restart envelope is set and the gate opens;
- the call in which pitch, waveform, pulse and filter tables start, and the calls in which they stand still;
- whether a command acts with its note or later;
- the order in which the voices are written, the order of envelope and gate within a voice, and the time between the writes;
- the pitch table, and where its values end.

These facts become the timing rules. Do not derive them by trying values.

## 4. Rank the causes

- List the first difference of each song and group the songs by cause. Estimate for each cause how many songs would match without it.
- Correct the cause that holds back the most songs, measure all songs, and repeat. A correction that makes any song worse stays out until the reason is known.
- Measure every new language feature on its own before it is used in a conversion. Some of them make songs worse.

## 5. Know the limit of the envelope

The envelope generator can start a note up to 33 ms late, depending on a few cycles between two writes. Before you correct a difference of the envelope level, move the writes of the original by about 4 cycles and compare the original with itself. If the result already differs, the cause is not in the text. Report these songs separately. Do not change the limit or the measurement because of them.

## 6. Measure the way back

- Measure original > text > tracker as well as original > text. An exact text can need more instruments or table rows than the target has, so that a conversion fails that worked before.
- A change is ready when every conversion that worked before still works and none sounds worse.
- A conversion to the same format follows the same way and has no shortcut.

## 7. Keep the text readable

- A slide, a glide or a vibrato that the language can state exactly stays a slide, a glide or a vibrato. A table replaces it only where the musical form is not exact ([0004](adr/0004-readable-text.md)).
- Name each loss that remains.
- If nothing readable expresses a behaviour, describe the case in a [spec](specs/README.md). Do not hide data in the text ([0006](adr/0006-no-register-lists.md)).

## 8. Keep the evidence honest

- Never raise a time limit, lower a threshold or remove a check to make a result pass.
- State the measure, the length and the number of songs with each figure, and check the figure of another person or agent with the strict measure before you report it.
- Tests use original music ([0017](adr/0017-third-party-material.md)). Public files and commit messages do not name analysed third-party songs.
