// Converts a corpus project with SIDWave and verifies the result with the native players. Only here do the converter and
// its exporters take part; the source bytes always come from the encoders of the tests.
import fs from "node:fs";
import path from "node:path";
import { convert } from "../../src/interchange/convert.ts";
import { classifyError } from "../../src/cliCore.ts";
import { verifyConversion } from "../../src/verify/native/verifyConversion.ts";
import { toolPath } from "../helpers/differentialTools.mjs";
import { FORMATS, toolEnv } from "./formats.mjs";
import { ctPlayer } from "./encoders/ct.mjs";

/** The player that a CheeseCutter or SID Factory II output embeds. */
function driver(target, sids) {
  if (target === "cheesecutter") return ctPlayer();
  if (target !== "sf2") return undefined;
  const name = sids > 1 ? "sf2driver11_05_2sid.prg" : "sf2driver11_05.prg";
  return fs.readFileSync(path.join(toolPath("SIDWAVE_SF2_DIR"), "SIDFactoryII/drivers", name));
}

/** `{ output, losses }`, or `{ error }` with the category of the error; `internal` is a defect of SIDWave. */
export async function convertProject(bytes, source, target, sids = 1) {
  try {
    const bytesOfDriver = driver(target, sids);
    const result = await convert(bytes, { from: source, to: target, inputName: `song.${FORMATS[source].extension}`, ...(bytesOfDriver ? { driver: bytesOfDriver } : {}) });
    return { output: Buffer.from(result.output), losses: result.losses };
  } catch (error) {
    const { category, message } = classifyError(error);
    return { error: { category, message: message.replace(/\/[^\s'"]*\//g, "").slice(0, 200) } };
  }
}

export function verifyProject(bytes, source, converted, target) {
  return verifyConversion(
    { bytes, format: source, name: `song.${FORMATS[source].extension}` },
    { bytes: converted.output, format: target, name: `output.${FORMATS[target].extension}` },
    { env: toolEnv(), losses: converted.losses, limitCalls: 20_000, timeLimitMs: 120_000 },
  );
}

/** One measurement of the baseline: the statuses of `project`, `musical` and `register` for one conversion. */
export async function measure(bytes, source, target, sids) {
  const converted = await convertProject(bytes, source, target, sids);
  if (converted.error) return { refused: converted.error };
  try {
    const { guarantees } = await verifyProject(bytes, source, converted, target);
    const { project, musical, register } = guarantees;
    return {
      project: project.status, musical: musical.status, register: register.status, level: register.level,
      reasons: Object.fromEntries(["project", "musical", "register"].filter((n) => guarantees[n].reason).map((n) => [n, guarantees[n].reason])),
    };
  } catch (error) {
    return { crash: String(error?.stack ?? error).slice(0, 600) };
  }
}
