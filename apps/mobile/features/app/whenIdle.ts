/**
 * Run `task` once the browser is idle after the current work, and answer the
 * cancel. App code split (SUPA-224): what the first screen doesn't need waits
 * here, so it doesn't compete with the chunks that draw that screen.
 *
 * `requestIdleCallback` with `timeoutMs`, so a busy page still runs it. Where
 * there is none (Safari), a frame and then a macrotask: after the next paint.
 */
export function whenIdle(task: () => void, timeoutMs: number): () => void {
  if (typeof requestIdleCallback === "function") {
    const handle = requestIdleCallback(task, { timeout: timeoutMs });
    return () => cancelIdleCallback(handle);
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const frame = requestAnimationFrame(() => {
    timer = setTimeout(task, 0);
  });
  return () => {
    cancelAnimationFrame(frame);
    if (timer !== undefined) clearTimeout(timer);
  };
}
