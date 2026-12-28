# Design of `sidwave live`

## Goal and requirements

`sidwave live <score>` watches a score, plays it, and replaces what is playing on every save. A changed note, tempo or
instrument is heard within a fraction of a second, and the tune continues where it was.

- From save to changed sound: under 300 ms for a note, tempo or instrument edit of a long tune, including all audio
  buffering.
- The tune continues at the same bar and beat, also after a tempo change.
- An invalid save keeps the last valid version playing and prints `file:line:column`.
- Linux, macOS and Windows, with nothing to install beyond `npm install` and no native add-on.
- A local server binds to 127.0.0.1 only, serves only its own page and stream, and rejects foreign hosts and origins.
- `sidwave watch` keeps its behaviour. It restarts the tune, and it also plays on VICE and an Ultimate.

## Starting point (measured on the development machine, 8 cores, `chiptune_drive`, 88 bars, 154 s)

| Step, warm process | Time |
| --- | --- |
| Parse the score (YAML alone: 41 to 72 ms) | 65 to 85 ms |
| Compile the whole score to a SID file | 193 to 409 ms |
| Compile one or two sections | 90 to 157 ms |
| Open a reSIDfp engine and render 50 ms | 177 ms |
| Render 10 s with reSIDfp | 3.3 s |
| Render 10 s with SIDLite | 0.3 s |

Two results shape the design. A whole parse, compile and engine start does not fit in 300 ms without work on each step.
Reaching a bar by rendering up to it is impossible: 28 s into a section would take reSIDfp about 9 s.

## Architecture

```text
main thread      file watcher, messages, audio output (program or page), position heard so far
compile worker   parse, compile, run the player on the 6502 emulator up to the position, snapshot
render worker    reSIDfp; renders the current version ahead, prepares the next one, crossfades
```

The threads keep the sound running while a version compiles.

### Continuing at the same bar and beat

1. The audio output reports how many samples were heard. The timeline clock of the playing version turns that into a bar
   and a beat within the bar.
2. The compile worker finds the same bar and beat in the new version, whose tempo may differ. If the new version is
   shorter, playback continues from its loop point.
3. It runs the compiled player on the 6502 emulator (`sidwaveEmulator.ts`, unchanged) from the first call up to shortly
   before that position. No sound is produced, so this costs milliseconds.
4. The memory of the player, its zero page, its timer and the SID registers become a small SID file. Its init routine
   restores the registers and the envelope levels, and its play routine is that of the score.
5. The render worker loads that file, renders until it has caught up with the position that is heard, and crossfades
   over about 10 ms at the same beat. The audio stream itself is never closed.

If a score cannot be continued this way, the section that holds the bar is compiled and rendered up to the bar. That is
slower, but still correct.

### Making a version ready quickly

- The file is read at once instead of after a quiet period. An unreadable or invalid text is reported only when the file
  has stayed the same for a moment, because an editor may still be writing it.
- Engines are opened in advance, so a new version does not wait for one.
- The compiler is profiled, and repeated work is removed without a change of its output. The hashes of all examples check
  that. If the whole compile is still too slow, the sections around the position are compiled first and the whole score
  replaces them in the background.
- Lint runs after the new version sounds.

## Audio route

| System | Route | Reason |
| --- | --- | --- |
| Linux with `paplay` | PCM on its standard input | Installed on common desktops, and starts without a click. `paplay --verbose` is expected to report the time played; without that, the amount buffered in the pipe is unknown |
| macOS, Windows, other Linux systems | A page in the default browser with an AudioWorklet | macOS `afplay` and Windows `SoundPlayer` play files only, not a stream. A browser is on every such system |

The page needs one click before the browser allows sound. The page reports the samples it has played, and it can replace
samples it holds but has not played, so its buffer does not add to the reaction time.

Rejected: a waveOut helper in PowerShell (compiles C# at the start, is often blocked by policies, and cannot be verified
by ear here), native npm add-ons (excluded by the requirements), and `ffplay` or `mpv` as the default (extra
installation, and they read far ahead of what they play).

### Local server

It listens on 127.0.0.1 on a free port and serves a fixed list of paths. The address holds a random token. A request with
another `Host` or a foreign `Origin` gets status 403. No file of the user is served.

## Latency budget

| Step | Budget |
| --- | --- |
| Notice the change and read the file | 15 ms |
| Parse | 70 ms |
| Compile | 100 ms |
| Run the player to the position, snapshot | 30 ms |
| Load, render the first samples | 25 ms |
| Audio buffers | 60 ms |
| Total | 300 ms |

The final measurement is made at the end of the chain: the monitor of a separate PulseAudio null sink is recorded, and the
time from the save to the first changed sound in the recording is taken.

## Test plan

- Continuation: the bar and beat after a note edit and after a tempo edit; the end of a shortened score.
- Snapshot: the register writes after the snapshot equal those of the uninterrupted tune.
- Invalid save: the old version plays on, and the message has the line and column.
- Server: foreign host, foreign origin, wrong token, unknown path, bind address.
- Latency: from save to changed samples at the output, with a bound that a slow CI machine meets.
- The first-path workflow runs `live` on Linux, Windows and macOS with an output that discards the sound.
- Not testable in CI: sound by ear on macOS and Windows.
