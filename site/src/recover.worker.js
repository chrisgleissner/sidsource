// Use the CLI's tracer, emulation, and recovery defaults on the uploaded bytes.
import { createLibsidplayfpEngine } from "../../sidsource/dist/engine/libsidplayfp.js";
import { reconstructSid } from "../../sidsource/dist/reconstruct/reconstruct.js";
import { build } from "./build-score.js";

const engine = createLibsidplayfpEngine({
  emulation: "sidlite",
  importModule: () => import(new URL("./engine/index.js", self.location.href).href),
});
const progress = (text) => self.postMessage({ type: "progress", text });

self.onmessage = async ({ data: { bytes, seconds } }) => {
  try {
    let first = true;
    const tracer = {
      ...engine,
      async trace(request) {
        if (!first) return engine.trace(request);
        first = false;
        let shown = 0;
        const trace = await engine.trace({
          ...request,
          onProgress(fraction) {
            const step = Math.floor(fraction * 10);
            if (step > shown && step < 10) {
              shown = step;
              progress(`Tracing the first ${seconds} seconds… ${step * 10}%`);
            }
          },
        });
        progress("Recovering and checking the score…");
        return trace;
      },
    };
    const { score, report } = await reconstructSid(bytes, { seconds, engine: tracer, audible: true });
    if (!report.compile?.ok) throw new Error(report.compile?.error);
    progress("Building the score for playback…");
    const built = build(score, { plain: true });
    const losses = [...new Set(report.unsupported.map(({ detail }) => detail))];
    if (report.compile.turboFallback) losses.push(report.compile.turboFallback.message);
    self.postMessage({ type: "score", score, built, losses }, [built.prg.buffer, built.sid.buffer]);
  } catch {
    self.postMessage({ type: "failed" });
  }
};
