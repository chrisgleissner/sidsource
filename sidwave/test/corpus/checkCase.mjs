// What must hold for every generated project: it encodes deterministically, the project reader and the editor's player
// agree with its definition, and converting and verifying it neither crashes nor varies. Whether a conversion keeps the
// music is measured by the baseline and is not asserted here.
import { isDeepStrictEqual } from "node:util";
import { encode } from "./build.mjs";
import { horizonOf, judge, play, readProject } from "./check.mjs";
import { convertProject, verifyProject } from "./convert.mjs";
import { FORMATS, FORMAT_IDS } from "./formats.mjs";
import { generate, random } from "./generator.mjs";
import { shrink } from "./shrink.mjs";

const text = (error) => String(error?.stack ?? error).slice(0, 800);

/**
 * The first failure of a definition, as `{ kind, message }`, or undefined. `targets` are the formats to convert to;
 * `twice` also repeats the verification.
 */
export async function failureOf(format, spec, expect, targets, twice = false) {
  let stage = "encode";
  try {
    const { bytes, unsupported } = encode(format, spec);
    if (unsupported) return { kind: "unsupported", message: unsupported };
    if (!bytes.equals(encode(format, spec).bytes)) return { kind: "encode-nondeterminism", message: "two encodings differ" };
    stage = "reader";
    const read = readProject(format, spec, bytes);
    if (read.length) return { kind: "reader", message: read.join("; ") };
    stage = "native";
    const { states } = await play(format, bytes, horizonOf(spec, expect));
    const played = judge(spec, expect, states);
    if (played.length) return { kind: "native", message: played.join("; ") };
    for (const target of targets) {
      stage = `convert to ${target}`;
      const first = await convertProject(bytes, format, target, spec.sids);
      if (first.error?.category === "internal") return { kind: "convert-crash", target, message: first.error.message };
      if (!isDeepStrictEqual(first, await convertProject(bytes, format, target, spec.sids))) return { kind: "convert-nondeterminism", target, message: "two conversions differ" };
      if (first.error) continue;
      stage = `verify ${target}`;
      const report = await verifyProject(bytes, format, first, target);
      if (twice && !isDeepStrictEqual(report, await verifyProject(bytes, format, first, target))) return { kind: "verify-nondeterminism", target, message: "two verifications differ" };
    }
    return undefined;
  } catch (error) {
    const kind = stage.startsWith("verify ") ? "verify-crash" : `${stage.split(" ")[0]}-crash`;
    return { kind, ...(stage.includes(" ") ? { target: stage.split(" ").at(-1) } : {}), message: text(error) };
  }
}

/** The formats whose encoder and native player are present. */
export const available = () => FORMAT_IDS.filter((f) => FORMATS[f].encodes() && FORMATS[f].plays());

/**
 * Checks the case of one seed; a failing one is shrunk. `formats` are the formats to generate and convert between.
 * Returns `{ seed, format, features, target, failure?, definition?, shrunk? }`.
 */
export async function checkSeed(seed, { formats = available(), shrinkBudget = 200 } = {}) {
  let made;
  try {
    made = generate(seed, formats);
  } catch (error) {
    return { seed, failure: { kind: "generator-crash", message: text(error) } };
  }
  const { format, features, spec, expect } = made;
  const target = formats[random(seed ^ 0x7a9e).int(0, formats.length - 1)];
  const twice = seed % 8 === 0;
  const failure = await failureOf(format, spec, expect, [target], twice);
  const result = { seed, format, features, target };
  if (!failure) return result;
  const same = async (candidate) => (await failureOf(format, candidate, expect, failure.target ? [failure.target] : [], failure.kind === "verify-nondeterminism"))?.kind === failure.kind;
  const { spec: definition, tried } = await shrink(spec, same, shrinkBudget);
  return { ...result, failure, shrunk: tried, expect, definition };
}
