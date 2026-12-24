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
 * card without one). When a rate limit hit an environment account that still has healthy peer accounts in the same
 * harness, do not rest the whole harness so the gateway fails over to the next healthy account first.
 */
export function restAfter(run, { exit, result, stopped = false }, now = Date.now()) {
  if (run?.backup !== true || run?.fallback === true) return null;
  // Someone stopped it (`bot_run stop`): that says nothing about its harness.
  if (stopped) return null;
  const rateLimited = result?.limited === true || result?.codexFailure === "rate";
  if (rateLimited && run?.environmentHealthyPeers === true) return null;
  // A clean model turn whose last inbox read failed did its work (the runner reconciles it): no reason to rest.
  const failed = result?.limited === true || result?.is_error === true || (exit !== 0 && result?.modelExit !== 0);
  return failed ? now + FALLBACK_MS : 0;
}

/** What the next start adds to its ask while the card's own harness rests: the gateway starts its fallback if it has one. */
export function fallbackAsk(until, now = Date.now()) {
  return restingAt(until, now) ? { fallback: true } : {};
}

/** A card's own harness that can't even start rests, so the retry goes to its fallback. */
export async function rest(storage, run, now = Date.now()) {
  if (run?.backup === true && run?.fallback !== true) await storage.put("fallbackUntil", now + FALLBACK_MS);
}

/** Saves what a finished run means for the rest; true when the next runs are handed to the fallback. */
export async function restAfterRun(storage, run, ended, now = Date.now()) {
  const until = restAfter(run, ended, now);
  if (until !== null) await storage.put("fallbackUntil", until);
  return until !== null && until > 0;
}
