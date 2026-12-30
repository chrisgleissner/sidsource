// Runs a SID-Wizard module in SID-Wizard's own player through the native adapter
// (src/verify/native/adapters/sidwizard.ts), which assembles the exporter of a local SID-Wizard checkout with 64tass.
// Nothing from the checkout is committed or copied into the repository.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { sidWizardAdapter } from "../../src/verify/native/adapters/sidwizard.ts";
import { captureExecution, callWrites } from "../../src/verify/native/execution.ts";
import { toolPath } from "./differentialTools.mjs";

const ROOT = toolPath("SIDSOURCE_SIDWIZARD_DIR");

const have64tass = () => { try { execFileSync("64tass", ["--version"], { stdio: "ignore" }); return true; } catch { return false; } };

/** True when the SID-Wizard sources and the 64tass assembler are there. */
export const haveSwmPlayer = () => fs.existsSync(path.join(ROOT, "native/sources/exporter.asm")) && have64tass();

/** The SID registers ($D400 to $D43F) after each of `calls` player calls of the first subtune. */
export async function swmPlayerCalls(swm, calls) {
  const project = await sidWizardAdapter.load(swm, { env: { ...process.env, SIDSOURCE_SIDWIZARD_DIR: ROOT } });
  assert.equal(project.reason, undefined, project.message);
  const { image } = project.subtunes[0];
  const run = captureExecution(image, { maxCalls: calls });
  assert.equal(run.failure, undefined);
  const registers = new Uint8Array(0x40);
  return Array.from({ length: calls + 1 }, (_, call) => {
    const { from, to } = callWrites(run, call);
    for (let i = from; i < to; i++) registers[image.sidAddresses[run.sid[i]] - 0xd400 + run.register[i]] = run.value[i];
    return registers.slice();
  }).slice(1);
}
