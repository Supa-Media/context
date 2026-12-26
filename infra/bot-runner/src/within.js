/**
 * A container exec, a snapshot or a gateway call that never answers must not hold the object's alarm past its wall
 * time: the run then never finishes, its state stays "finishing" and every retry hangs the same way (Workhorse,
 * 2026-12-17, a 2-hour run stuck for over half an hour after its model was stopped). Each such step gets a bound.
 */
export const STEP_MS = 60_000;
export const SNAPSHOT_MS = 240_000;

/** Why a step in the box failed, as a word safe to log: the error's own text can quote what was run. */
export function whyFailed(error) {
  const message = String(error?.message ?? "");
  if (message.endsWith(" timed out")) return "timeout";
  return message.startsWith("The box ") ? "refused" : "unreachable";
}

/** `promise`, or a rejection after `ms`; the caller's own catch then handles it as any other failed step. */
export function within(promise, ms = STEP_MS, what = "step") {
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timed out`)), ms);
  });
  return Promise.race([Promise.resolve(promise), late]).finally(() => clearTimeout(timer));
}
