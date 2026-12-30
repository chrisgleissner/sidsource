# Design of `sidsource live`

## Goal and requirements

`sidsource live <score>` watches a score, plays it, and replaces what is playing on every save. A changed note, tempo or
instrument is heard within a fraction of a second, and the tune continues where it was.

- From save to changed sound: under 300 ms for a note, tempo or instrument edit of a long tune, including all audio
  buffering.
- The tune continues at the same bar and beat, also after a tempo change.
- An invalid save keeps the last valid version playing and prints `file:line:column`.
- Linux, macOS and Windows, with nothing to install beyond `npm install` and no native add-on.
- A local server binds to 127.0.0.1 only, serves only its own page and stream, and rejects foreign hosts and origins.
- `sidsource watch` keeps its behaviour. It restarts the tune, and it also plays on VICE and an Ultimate.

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
Reaching a bar by rendering up to it is too slow: 28 s into a section would take reSIDfp about 9 s.

The machine had a load average of 25 to 35 during these first measurements, so the times are upper values. Repeating the
work shows a second effect: after about 15 repetitions in one process the whole parse and part compile takes 70 ms of CPU
time, a sixth of what it takes the first time. The cost of an edit is mostly code that the JavaScript engine has not
optimised yet, not work that the compiler could leave out. The compiler is therefore unchanged.

## Architecture

```text
main thread      file watcher, sound engine, output (program or page), position
worker thread    parse, compile, run the player on the 6502 emulator, send its register writes
```

| File in `src/play/live/` | Content |
| --- | --- |
| `worker.ts` | Reads and compiles the score: first a part, then the whole |
| `trace.ts` | Runs the compiled player on the 6502 emulator (`sidSourceEmulator.ts`) and records its writes |
| `version.ts` | Bars and beats of a version, and its queue of writes |
| `pump.ts` | The sound engine that never stops |
| `output.ts`, `page.ts` | Output through a program, and through a page in the browser |
| `live.ts` | Takes a new version over and feeds the output |

### One sound engine for all versions

A sound engine that starts with a new tune costs 60 ms and restarts every note. Instead, one engine runs for the whole
session. It holds a small C64 program whose play routine executes code from a ring of slots. Before each player call,
`pump.ts` writes a slot: the register writes that the score makes in that call, as 6502 code with the same distances in
cycles. The timer that sets the call rate is one of these registers, so scores with other call rates work too.

A new version takes over between two calls. The registers that differ are written, and the version's own writes follow. A
note that both versions hold keeps its envelope and phase, so no crossfade is needed.

libsidplayfp-wasm has no function to write C64 memory. `render()` returns a view of the memory of the WebAssembly module,
and `pump.ts` finds the C64 memory in it by a random marker in the program. A test compares the sound with that of the
SID file, so an update of the package that breaks this is found. A write function in libsidplayfp-wasm would be cleaner.

Another number, address or model of the SIDs, or another clock, needs a new engine. That interrupts the sound briefly.

### Continuing at the same bar and beat

1. The call that is rendered next gives the bar and the beat, through a table of the first call of each bar.
2. The worker compiles two sections from the one that holds the bar, played once. It runs the player on the 6502
   emulator up to the position. No sound is made, so this takes about 10 ms.
3. It sends all registers at that place and the writes of the next 1.5 s, then more on request.
4. The main thread skips the calls that have passed meanwhile and takes the new version over.
5. 120 ms later, unless another save came, the worker compiles the whole score. It replaces the part at the same bar and
   beat. On the bundled examples both make the same writes from there; only the constant writes of silent voices differ.

If the whole compile finds a mistake that the part does not have, the last version that was compiled whole returns.

### Making a version ready quickly

- The file is read at once, without a quiet period. A mistake is reported only when no other save followed for 80 ms,
  because an editor may write a file in steps.
- After the start the worker repeats the work of a save 20 times in the background, so that the JavaScript engine has
  optimised it before the first edit.
- The sound is rendered 50 ms ahead. When it runs out, this grows by 20 ms, up to 300 ms.

## Audio route

| System | Route | Reason |
| --- | --- | --- |
| Linux with `paplay` | PCM on its standard input | Installed on common desktops, and starts without a click. `paplay --verbose` reports the time played about 20 times a second; without such a report the amount that waits in the pipe is unknown |
| macOS, Windows, other Linux systems | A page in the default browser with an AudioWorklet | macOS `afplay` and Windows `SoundPlayer` play files only, not a stream. A browser is on every such system |

The page needs one click before the browser allows sound. The audio thread reports the samples it
has played about 80 times a second. The socket runs in a worker, because browsers slow down the timers of a hidden tab.

Rejected: a waveOut helper in PowerShell (compiles C# at the start, is often blocked by policies, and cannot be verified
by ear here), native npm add-ons (excluded by the requirements), and `ffplay` or `mpv` as the default (extra
installation, and they read far ahead of what they play).

### Local server

It listens on 127.0.0.1 on a free port and serves a fixed list of paths. The address holds a random token. A request with
another `Host` or a foreign `Origin` gets status 403. No file of the user is served.
It is written on plain sockets, because Bun does not deliver what a program writes to the socket of an HTTP upgrade.

## Measured reaction time

`scripts/measure-live.mjs` plays into a PulseAudio null sink, records its monitor, and finds the first place
that differs from the sound of the unedited score. The results are in [Performance](../performance.md#reaction-time-of-live): 192 to
222 ms through `paplay` and 236 to 285 ms through Chrome, at a load average of 4 to 7.

| Step | Typical time |
| --- | --- |
| Parse, compile two sections, run the player to the position | 90 to 120 ms |
| Sound that is rendered ahead | 50 ms |
| Notice the change, output buffers, recording | 45 ms (`paplay`), 100 ms (Chrome) |

## Tests

- `test/live.test.mjs`: slot code against the recorded writes, sound against that of the SID file, bar and beat across a
  tempo change, three edits of a long tune with a bound of 1.5 s, invalid saves, the return of the last valid version,
  shorter and ending scores, the refusals of the server, and the command with a stand-in for the page.
- `scripts/check-first-path.mjs`: the installed command with a stand-in audio program, on Linux, Windows and macOS.
- `scripts/check-live.mjs`: the installed command with its page in Chrome, on the same three systems. It reports the
  reaction time that the audio thread of the browser gives.

## Limits

- Nobody has listened to the page on macOS or Windows. The CI machines have no sound device.
- The delay of a real sound card or Bluetooth headphones is not in the measured times.
- Digi samples and the Ultimate Audio sampler are not heard, as with `play --target local`.
- `live` plays mono, as `play` does.
