/** Runs the same incremental work in synchronous and cooperative entry points. */
export function finishSteps<T>(work: Generator<void, T>): T {
  for (;;) {
    const next = work.next();
    if (next.done) return next.value;
  }
}

export async function runSteps<T>(work: Generator<void, T>, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted();
  let deadline = performance.now() + 16;
  for (;;) {
    const next = work.next();
    if (next.done) return next.value;
    if (performance.now() >= deadline) {
      await yieldToEventLoop(signal);
      deadline = performance.now() + 16;
    }
  }
}

export async function yieldToEventLoop(signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  await new Promise<void>((resolve) => {
    if (typeof setImmediate === "function") setImmediate(resolve);
    else setTimeout(resolve, 0);
  });
  signal?.throwIfAborted();
}
