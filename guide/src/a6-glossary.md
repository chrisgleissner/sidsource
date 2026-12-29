# Glossary {#app-glossary}

Arpeggio
:   The notes of a chord played in succession. On the SID this can suggest a chord on one voice.

Attack, decay, sustain, release
:   The envelope's rise time, decay time, held level and release time after gate off.

Bar
:   A group of beats, four unless `meter` says otherwise.

Beat
:   The unit that `tempo` counts per minute. In SIDSource, one beat is one quarter note.

Cutoff
:   The frequency around which the filter changes the sound. The SID register scale is 0 to 2047.

Effect
:   A change to notes, such as vibrato, or a short sound a game starts over the music.

Envelope
:   The loudness of a note from start to end.

Frame
:   One screen refresh, about 50.1245 per second on PAL. By default, the player runs once per frame.

Gate
:   The control bit that starts attack when raised and starts release when cleared.

Hard restart
:   A gate and envelope reset before an attack. SIDSource defaults to two frames with ADSR `0000`.

Kit
:   Letters that stand for drum instruments.

Layer
:   What one voice plays during one section.

Lint
:   The check for scores that compile but may not sound as meant.

Pattern
:   A list of notes of one voice.

Pulse width
:   The share of each period in which a pulse wave is high.

Resonance
:   The boost near the cutoff, 0 to 15.

Sample
:   A recorded or generated sound stored as a list of signal values.

Score
:   The text file that describes a piece of music.

Section
:   A number of bars with a layer for each voice that plays.

SID
:   Sound Interface Device, the C64 sound chip. It has three voices and one filter.

SID file
:   A file containing C64 player code and music data, usually in PSID or RSID format.

Song
:   One independent piece in a score. In a SID file with several, each is called a subtune.

Table
:   A list of steps that the player runs while a note sounds.

Tempo
:   Playback speed expressed in beats per minute or set by a grid of frame counts.

Voice
:   One line of music, playing one note at a time.

Waveform
:   The shape that a voice repeats: triangle, sawtooth, pulse or noise.
