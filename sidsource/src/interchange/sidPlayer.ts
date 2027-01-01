// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2025-2026 Christian Gleissner
// See LICENSE-EXCEPTION.md for the SIDSource Player Exception.
// What `sidsource info` can say about the player of a SID file, from the recognition SIDSource already has.

import { dirname, join, resolve } from "node:path";
import { existsSync } from "node:fs";
import type { CliIo } from "../cliCore.js";
import { identifySidPlayer, loadSidIdSignatures } from "../sidId.js";
import { readInput } from "../sidSourceTools.js";
import { formatDefinitions } from "./registry.js";

const CFG_LIMIT = 4 * 1024 * 1024;

/**
 * A format of the registry that claims the content of the SID file (an editor's memory image), else the first match of
 * a SIDId signature file when the user has one; SIDSource ships none.
 */
export function sidPlayerName(io: CliIo, bytes: Uint8Array, sidid: string | undefined): string {
  const image = formatDefinitions().find((f) => f.id !== "sid" && f.magic(bytes, ".sid") >= 0.9);
  if (image) return image.name;
  const cfg = sidid ?? process.env.SIDID_CFG ?? process.env.SIDIDCFG;
  if (cfg === undefined) return "not recognised; with the signature file of SIDId (--sidid <sidid.cfg> or SIDID_CFG) more players are known";
  const nfoPath = join(dirname(resolve(io.cwd, cfg)), "sidid.nfo");
  const limit = { cwd: io.cwd, maxBytes: CFG_LIMIT };
  const { db, info } = loadSidIdSignatures(readInput(cfg, limit), existsSync(nfoPath) ? readInput(nfoPath, limit) : undefined);
  const [match] = identifySidPlayer(bytes, db, info === undefined ? {} : { info });
  return match ? `${match.player} (SIDId signature, ${match.confidence} confidence)` : "not recognised by the SIDId signature file";
}
