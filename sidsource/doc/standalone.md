# Standalone archives

A standalone archive runs `sidsource` on a computer without Node.js: unpack it and start the script in it.

**No archive is published yet.** There is none on npm or on the GitHub releases page. You can get one in two ways:

- from a run of the [Standalone archives workflow](https://github.com/chrisgleissner/sidsource/actions/workflows/standalone.yaml): open a run and download the artifact for your system. GitHub requires you to be signed in, wraps the artifact in one more zip file and deletes it after a while;
- by building it from a clone, with Node.js 22.12 or later: `npm ci && npm run build && node sidsource/scripts/build-standalone.mjs`. The result is in `artifacts/standalone/`. `--target` builds for another system.

| System | File | Download size |
| --- | --- | --- |
| Linux, x64 | `sidsource-<version>-linux-x64.tar.gz` | about 51 MB |
| Linux, arm64 | `sidsource-<version>-linux-arm64.tar.gz` | about 51 MB |
| Windows 10 and 11, x64 | `sidsource-<version>-windows-x64.zip` | about 41 MB |
| macOS, Apple silicon | `sidsource-<version>-macos-arm64.tar.gz` | about 45 MB |
| macOS, Intel | `sidsource-<version>-macos-x64.tar.gz` | about 46 MB |

The oldest supported system versions are those of the [Node.js release](https://github.com/nodejs/node/blob/v24.x/BUILDING.md#platform-list) in the archive. The Linux archives need glibc, so they do not run on Alpine Linux.

## Verify the download

Each archive comes with a `.sha256` file that holds its SHA-256 sum. Compare it before you unpack. In the folder that holds both files:

```sh
sha256sum -c sidsource-<version>-linux-x64.tar.gz.sha256            # Linux
shasum -a 256 -c sidsource-<version>-macos-arm64.tar.gz.sha256      # macOS
```

In PowerShell, compare the two values that these commands print:

```powershell
(Get-FileHash sidsource-<version>-windows-x64.zip -Algorithm SHA256).Hash
Get-Content sidsource-<version>-windows-x64.zip.sha256
```

A matching sum shows that the archive is the file the sum was made from. It does not show who made it, so take both files from the workflow runs of this repository.

## Unpack and start

Linux and macOS, in a terminal:

```sh
tar -xzf sidsource-<version>-linux-x64.tar.gz
cd sidsource-<version>-linux-x64
./sidsource compile example/chiptune_drive.yaml -o chiptune_drive.prg
./sidsource render example/chiptune_drive.yaml -o chiptune_drive.wav
```

Windows: right-click the zip file, choose "Extract All", open the folder, then open a terminal there (in File Explorer, type `cmd` in the address bar):

```bat
sidsource.cmd compile example\chiptune_drive.yaml -o chiptune_drive.prg
sidsource.cmd render example\chiptune_drive.yaml -o chiptune_drive.wav
```

`sidsource` is a command line program: double-clicking the start script shows no window that stays open.

To run `sidsource` from any folder, add the unpacked folder to your `PATH`, or on Linux and macOS make a symbolic link to the `sidsource` script in a folder that is on the `PATH`. Keep the folder complete: the script uses the files beside it.

`sidsource play` needs an external audio player or a C64 device, as with the npm package; see [Playing and watching](command-line.md#playing-and-watching).

## Warnings on Windows and macOS

The archives and their start scripts are not signed, and the macOS scripts are not notarised. The Node.js program in `runtime/` is the unchanged file of the Node.js project, which signs its Windows and macOS releases. The exact wording of a warning depends on the system version and its settings. The texts below describe the documented behaviour of both systems; this project has not yet checked them by hand.

- **Windows** marks downloaded files. Starting `sidsource.cmd` from File Explorer can show "Open File - Security Warning" or "Windows protected your PC" (SmartScreen) with an unknown publisher; SmartScreen offers "More info" and then "Run anyway". A computer managed by an organisation, or with Smart App Control on, may block the script without that choice.
- **macOS** marks downloaded files as quarantined, and Archive Utility passes the mark on to the unpacked files. Starting `sidsource` can then report that the developer cannot be verified. After one attempt, "System Settings > Privacy & Security" offers "Open Anyway". The other way is to remove the mark from the whole folder: `xattr -dr com.apple.quarantine sidsource-<version>-macos-arm64`.

A warning says that the system does not know who made the file. It does not say that the file is safe or harmful. Allow it only if you took the archive from this repository's workflow or built it yourself, and its SHA-256 sum matches. If not, do not run it. You can read the start script in a text editor; it starts `runtime/node` with the program in `app/`.

## Contents and licences

`README.txt` in the archive gives the first steps and lists the folders. SIDSource is under GPL-2.0-or-later with the [Player Exception](licensing.md), and its source is in `source/`. The engine [libsidplayfp-wasm](https://github.com/chrisgleissner/libsidplayfp-wasm) is in `app/node_modules/libsidplayfp-wasm` with its licence, notices and complete corresponding source (`dist/complete-source.tar.gz`). `THIRD-PARTY-NOTICES.txt` lists the other works, among them Node.js, whose licence is `runtime/LICENSE`.

## Why the official runtime and a start script

The archive holds the unchanged official Node.js program and the npm package's own files, so it behaves like the npm package and keeps the signature that the Node.js project puts on that program. Node.js single executables and `bun build --compile` were tried and rejected: both need one bundled file, which the package's top-level `await`, its data files and its own restarts of `process.execPath` do not allow without changing the source, and Bun would also run the program on another JavaScript engine than the tested package.

## For maintainers

`sidsource/scripts/standalone-runtime.json` pins the Node.js version and the SHA-256 of each download, taken from `https://nodejs.org/dist/v<version>/SHASUMS256.txt`. Update all entries together. Entries in an archive are sorted, have the time of the built commit (or `SOURCE_DATE_EPOCH`) and no owner, so two builds of one commit with the same installed packages and Node.js version give the same bytes. `sidsource/scripts/test-standalone.mjs <archive>` tests an archive on the system it is for.
