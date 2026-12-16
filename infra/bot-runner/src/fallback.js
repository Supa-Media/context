// A card's own harness rests after a failed or limited run, and its runs go to its fallback (Codex) meanwhile
// (`fallbackOf` in packages/shared/src/botRunner.cjs). The runner only says so; the gateway decides what starts.

/** How long the card's own harness rests before a run tries it again. */
export const FALLBACK_MS = 3 * 60 * 60 * 1000;

/** Whether the next start should ask for the fallback: the card's own harness is resting. */
export function restingAt(until, now = Date.now()) {
  return Number.isFinite(until) && until > now;
}

/**
 * When the card's own harness should rest until, after a run on it ended: a failure, a timeout or a limit hands the
 * next runs to the fallback; a clean run clears it. Null when there is nothing to change (a run on the fallback, or a
 * card without one).
 */
export function restAfter(run, { exit, result }, now = Date.now()) {
  if (run?.backup !== true || run?.fallback === true) return null;
  // A clean model turn whose last inbox read failed did its work (the runner reconciles it): no reason to rest.
  const failed = result?.limited === true || result?.is_error === true || (exit !== 0 && result?.modelExit !== 0);
  return failed ? now + FALLBACK_MS : 0;
}
