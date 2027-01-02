/**
 * `convex-test`, remembering each backend a test file opened (`vitest.config.ts` puts this in its place).
 *
 * Test files share a worker, and a scheduled job still running when its file ends would call the next file's stand-in
 * `fetch` (waitlistText counted eight such calls, 2026-12-26). `__tests__/cleanup.setup.ts` lets those jobs end first.
 */
import { convexTest as open } from "convex-test-itself";

export * from "convex-test-itself";

type Running = { finishInProgressScheduledFunctions(): Promise<void> };
const opened = new Set<Running>();

export const convexTest = ((...args: Parameters<typeof open>) => {
  const t = open(...args);
  opened.add(t);
  // Its workspaces' ids are the last backend's over again (`__tests__/standIn/looksObject.helpers.ts`).
  delete (globalThis as { __looksObjects?: unknown }).__looksObjects;
  return t;
}) as typeof open;

/** Resolves when no job is running in any backend opened so far, or after `ms`: a job can wait on something that is gone. */
export async function jobsEnded(ms: number, later: typeof setTimeout) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<void>((resolve) => (timer = later(resolve, ms)));
  await Promise.race([Promise.allSettled([...opened].map((t) => t.finishInProgressScheduledFunctions())), limit]);
  clearTimeout(timer);
}

export const forgetBackends = () => opened.clear();
