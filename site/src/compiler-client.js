// The compiler runs in a worker that is loaded on the first call. Used by the page and by the guide.

/** A call that takes longer than this ends the worker, so that a file that stalls the compiler does not stall the page. */
export const COMPILER_TIMEOUT_MS = 60_000;

let compiler;
let asked = 0;
const pending = new Map();

/** Ends the worker and every call that waits for it. */
function abandon(message) {
  compiler.terminate();
  compiler = undefined;
  for (const [, reject, timer] of pending.values()) {
    clearTimeout(timer);
    reject(Object.assign(new Error(message), { stopped: true }));
  }
  pending.clear();
}

export function compilerCall(op, payload) {
  if (!compiler) {
    compiler = new Worker(new URL("compiler.worker.js", import.meta.url), { type: "module" });
    compiler.onmessage = ({ data }) => {
      if (!pending.has(data.id)) return;
      const [resolve, reject, timer] = pending.get(data.id);
      clearTimeout(timer);
      pending.delete(data.id);
      if (data.ok) resolve(data.result); else reject(Object.assign(new Error(data.error.message), data.error));
    };
    compiler.onerror = () => abandon("The compiler could not be loaded; check the connection and reload the page.");
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => abandon(`The compiler did not finish within ${COMPILER_TIMEOUT_MS / 1000} seconds.`), COMPILER_TIMEOUT_MS);
    pending.set(++asked, [resolve, reject, timer]);
    compiler.postMessage({ id: asked, op, ...payload });
  });
}

/** What the player needs to know about a built score. */
export const trackOf = (key, built) => ({
  key, sid: built.sid, title: built.title, duration: built.duration, loops: built.loops, loopSeconds: built.loopSeconds, meta: built,
});
