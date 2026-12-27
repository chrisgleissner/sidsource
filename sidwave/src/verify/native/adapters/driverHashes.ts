// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner

/**
 * The pinned players of the native adapters (V52). A project file carries its player, so an adapter hashes the player
 * code in the file and runs it only when it matches one of these entries. Hashes of third-party code; no code.
 */

/**
 * CheeseCutter's player. Sources: `tunes/*.ct` of the v2.10 archive and `player.bin` assembled from its
 * `src/c64/player_v4.acme` (mono), and `tunes/test.ct` of the stereo branch (2.9-2SID, `player_v4s.acme`). The
 * download pins of the archives are in `test/fixtures/differential.lock.json`.
 *
 * Hashed, in this order: the pointer table and version text at $0FA0 (the editor and this adapter find the song data
 * through it), the code and frequency table from $1000 up to the voice flags, and the constant tables that lie between
 * the player variables (voice bit masks, gate masks, SID register offsets). Excluded: the voice flags, editor flag and
 * state byte, every variable behind the constant tables (the editor saves whatever playback left there), and the song
 * data from $2000 on. The editor's own routines at $F000 and above never run.
 */
export const CHEESECUTTER_PLAYERS = [
  { voices: 3, sha256: "fc1a85d8324d3335bf07dbeb1d003856148edcd72f41082896a00d70696399f2", voiceFlags: 0x1923, hashed: [[0x0fa0, 0x0ff6], [0x1000, 0x1923], [0x1928, 0x1930]], transposeShadow: [0x1944, 0x1947] },
  { voices: 6, sha256: "492e2bcd3dafdb2e4c6f07551f9361015ec40f54945b1059a2d468f64d03cf27", voiceFlags: 0x199b, hashed: [[0x0fa0, 0x0ff6], [0x1000, 0x199b], [0x19a3, 0x19b4]], transposeShadow: [0x19d7, 0x19dd] },
] as const;

/**
 * SID Factory II drivers: `SIDFactoryII/drivers/*.prg` and the older builds inside `SIDFactoryII/music/*.sf2` of the
 * pinned source archive (`differential.lock.json`).
 *
 * Hashed: the bytes from $1000 for `length` bytes, which are the code and the constant tables behind it, with the bytes
 * of `patched` (offsets) set to zero: operands that the driver itself rewrites while it plays. Excluded: everything
 * behind `length`, which is the driver's variables (all written by its init or update routine) and then the song data.
 * The header is not hashed; the adapter requires the init and update addresses and the addresses of the order list
 * pointer tables to be the pinned ones, because it calls the former and writes the latter.
 */
export const SF2_CODE_TOP = 0x1000;
export const SF2_INIT = 0x1000;
export const SF2_UPDATE = 0x1006;

export type Sf2Pin = { version: string; tracks: number; length: number; patched: readonly number[]; orderPointersLow: number; orderPointersHigh: number; sha256: string };

export const SF2_DRIVERS: readonly Sf2Pin[] = [
  { version: "11.00.0", tracks: 3, length: 0x06cb, patched: [0x024c, 0x031c], orderPointersLow: 0x2324, orderPointersHigh: 0x2327, sha256: "f430947f55c99dbb286f3cf45e8d8770a5d31eede48f35d6779236aff90c0191" },
  { version: "11.01.0", tracks: 3, length: 0x0723, patched: [0x0267, 0x0337], orderPointersLow: 0x237c, orderPointersHigh: 0x237f, sha256: "2686f67c68bf58d8277272c1d2985befd0eddb735bb4d0f1ee9e210841628ba5" },
  { version: "11.02.1", tracks: 3, length: 0x075b, patched: [0x0272, 0x036f], orderPointersLow: 0x23b4, orderPointersHigh: 0x23b7, sha256: "ded47cc530fb393439427a12e5a022209e7522ae717bdf8289776bd0787d89c8" },
  { version: "11.03.0", tracks: 3, length: 0x0788, patched: [0x0288, 0x0385], orderPointersLow: 0x23e3, orderPointersHigh: 0x23e6, sha256: "9d582c3a44c312794c1b037769b2ff18755bf51358ad40fbfe0977aab185dcfd" },
  { version: "11.04.0", tracks: 3, length: 0x07a7, patched: [0x02a7, 0x03a4], orderPointersLow: 0x2402, orderPointersHigh: 0x2405, sha256: "cf3fbe9f9676b37dfb868436dce0bfaf5ad30f53a9d938b33ecc0d395a61facf" },
  { version: "11.04.1", tracks: 3, length: 0x07b9, patched: [0x02b9, 0x03b6], orderPointersLow: 0x2414, orderPointersHigh: 0x2417, sha256: "eb971b1b9630661ec3ab65cf0a380c1bcbfc1874a6ea37127cd45ee72c5edc42" },
  { version: "11.05.0", tracks: 3, length: 0x076e, patched: [0x02ab, 0x03a8], orderPointersLow: 0x23b9, orderPointersHigh: 0x23bc, sha256: "add403302ad79676684f3d82f98a526983d88411580ce548a4e02edb5cf24ef6" },
  { version: "11.05.0", tracks: 6, length: 0x07a9, patched: [0x02c3, 0x03c3], orderPointersLow: 0x246a, orderPointersHigh: 0x2470, sha256: "a88742ef44bfea91d80881d2d9826e3c9a3c0181d95bb396e2416231597fe29c" },
  { version: "11.05.0", tracks: 9, length: 0x07be, patched: [0x02cb, 0x03cb], orderPointersLow: 0x24f5, orderPointersHigh: 0x24fe, sha256: "ef2c6f47a548f3d8cc08421bf3d774dd7a797447dc73b87f942bd1b079dc14af" },
  { version: "11.05.0", tracks: 12, length: 0x07cb, patched: [0x02cb, 0x03cb], orderPointersLow: 0x2578, orderPointersHigh: 0x2584, sha256: "f00f1da9c0bee3f2763b2717c617a279ec61b37d65c903a7e8a4330b1e588824" },
  { version: "12.00.0", tracks: 3, length: 0x041f, patched: [0x0182, 0x021b], orderPointersLow: 0x16bc, orderPointersHigh: 0x16bf, sha256: "c0545706f49744c3a3a8f15f4fd46c81003ee2738fe4211d5031d3b98a4e4f43" },
  { version: "12.00.1", tracks: 3, length: 0x0431, patched: [0x0194, 0x022d], orderPointersLow: 0x16ce, orderPointersHigh: 0x16d1, sha256: "1006dddd0ff742a908644ac9f0024dc285988df9e825dfb3ab2e8139b05d7f75" },
  { version: "13.00.0", tracks: 3, length: 0x04e8, patched: [0x01e4, 0x0266], orderPointersLow: 0x17ec, orderPointersHigh: 0x17ef, sha256: "e3bc9af15a3de82a61892bc3391deb700b94dfe4f2036e586db0f0bd6611c1c1" },
  { version: "13.00.1", tracks: 3, length: 0x04fa, patched: [0x01f6, 0x0278], orderPointersLow: 0x17fe, orderPointersHigh: 0x1801, sha256: "6dc20a3ddfbdf2b1836f1a86a81d54b33362627eb9d5eccab8436269bce2e657" },
  { version: "14.00.0", tracks: 3, length: 0x0500, patched: [0x01ed, 0x0253], orderPointersLow: 0x2033, orderPointersHigh: 0x2036, sha256: "fe3a974082a0c16644c0fddadc365894e78f1a6a81fd53c3ed431a6028ade7c3" },
  { version: "14.00.1", tracks: 3, length: 0x0512, patched: [0x01ff, 0x0265], orderPointersLow: 0x2045, orderPointersHigh: 0x2048, sha256: "5dad6d8a97cda0562abec2ec7044f2e3bec2ac71ed2c53dfc3064cc748e41dab" },
  { version: "15.00.0", tracks: 3, length: 0x03d4, patched: [0x0151, 0x01d4], orderPointersLow: 0x17f4, orderPointersHigh: 0x17f7, sha256: "248e4d7f0e5ae0e6f95e77de314febdf22ad63e0b7eeab4bc3e982a31cefebfc" },
  { version: "15.01.0", tracks: 3, length: 0x03d4, patched: [0x0151, 0x01d4], orderPointersLow: 0x17f4, orderPointersHigh: 0x17f7, sha256: "ddfb132607b6b0d8d42e25dc73ce447abdd18d3fadaba85404ec054328f3ff63" },
  { version: "15.02.0", tracks: 3, length: 0x03f5, patched: [0x016a, 0x01f5], orderPointersLow: 0x1815, orderPointersHigh: 0x1818, sha256: "4e2bd6dcc4c3e557dd000264093b0e96694bb593544fe9ea62ebd86a3850cbf9" },
  { version: "16.00.0", tracks: 3, length: 0x02d9, patched: [], orderPointersLow: 0x16f9, orderPointersHigh: 0x16fc, sha256: "d428a7b6174a7f7a6e7d1e8bb6d4c889d3131c7683708073b9563d5d162964e8" },
  { version: "16.01.0", tracks: 3, length: 0x02d9, patched: [], orderPointersLow: 0x16f9, orderPointersHigh: 0x16fc, sha256: "8f2e9c3294db92d335669afbfe8d732754249068e52c9683a2294c77f2bbdc22" },
  { version: "16.01.1", tracks: 3, length: 0x02e9, patched: [], orderPointersLow: 0x1709, orderPointersHigh: 0x170c, sha256: "1d326b2273c5c08448c436e246ed0415b788c0a93e88c4169d5b5acb5d21b56b" },
  { version: "148.00.0", tracks: 3, length: 0x064c, patched: [0x0278, 0x0336], orderPointersLow: 0x1e54, orderPointersHigh: 0x1e57, sha256: "593e926f1fd10de4977381d7863c871db8d2edad87fb54af531c9692fc2d79d2" },
  { version: "11.03.0", tracks: 3, length: 0x0780, patched: [0x0288, 0x0385], orderPointersLow: 0x23db, orderPointersHigh: 0x23de, sha256: "1d1438f0cefe8ca18d650eb32c5e98b597c87c2467f3da51488a1ba33484e06a" },
  { version: "12.01.0", tracks: 3, length: 0x042f, patched: [0x018c, 0x0225], orderPointersLow: 0x170e, orderPointersHigh: 0x1711, sha256: "3592ab65ae9f4febf86404cd8f7f297396df89102b9d62d310b51577cfdda692" },
];
