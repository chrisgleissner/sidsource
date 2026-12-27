// The compiler runs in a worker that is loaded on the first call. Used by the page and by the guide.

let compiler;
let asked = 0;
const pending = new Map();

export function compilerCall(op, payload) {
  if (!compiler) {
    compiler = new Worker(new URL("compiler.worker.js", import.meta.url), { type: "module" });
    compiler.onmessage = ({ data }) => {
      const [resolve, reject] = pending.get(data.id);
      pending.delete(data.id);
      if (data.ok) resolve(data.result); else reject(Object.assign(new Error(data.error.message), data.error));
    };
    compiler.onerror = () => {
      for (const [, reject] of pending.values()) reject(new Error("The compiler could not be loaded; check the connection and reload the page."));
      pending.clear();
      compiler = undefined;
    };
  }
  return new Promise((resolve, reject) => {
    pending.set(++asked, [resolve, reject]);
    compiler.postMessage({ id: asked, op, ...payload });
  });
}

/** What the player needs to know about a built score. */
export const trackOf = (key, built) => ({
  key, sid: built.sid, title: built.title, duration: built.duration, loops: built.loops, loopSeconds: built.loopSeconds, meta: built,
});
