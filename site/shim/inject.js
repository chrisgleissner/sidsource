export { Buffer } from "buffer";
export const process = { env: {}, cwd: () => "/", nextTick: queueMicrotask, argv: [], platform: "browser", cpuUsage: () => ({ user: 0, system: 0 }) };
// A browser worker has wall time but no per-process CPU timer or setImmediate.
export const setImmediate = (callback) => setTimeout(callback, 0);
