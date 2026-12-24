// A card's own harness rests after a failed or limited run, and its runs go to its fallback (Codex) meanwhile
// (`fallbackOf` in packages/shared/src/botRunner.cjs). The runner only says so; the gateway decides what starts.

//
// The gateway names the one sign-in a run is on (`run.step`, `apps/mcp/src/botRunner/signInSteps.js`): the bot's own, or
// one account of its environment. Each rests by itself (SUPA-300; Seyi, Dec 23, 2026), so a backup that hits its limit
// hands on to the next one, and the first is used again when its rest ends. A run without a step is from a gateway of
// before that, and keeps the one rest above.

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
  if (hitLimit(result) && run?.environmentHealthyPeers === true) return null;
  // A clean model turn whose last inbox read failed did its work (the runner reconciles it): no reason to rest.
  const failed = result?.limited === true || result?.is_error === true || (exit !== 0 && result?.modelExit !== 0);
  return failed ? now + FALLBACK_MS : 0;
}

/** Whether the provider refused this run for its usage limit. */
export function hitLimit(result) {
  return result?.limited === true || result?.codexFailure === "rate";
}

const STEP = /^[a-z0-9-]{1,40}\/[a-z0-9-]{1,40}$/;
/** The step a run is on, or null for a gateway that names none. */
export const stepIn = (run) => (typeof run?.step === "string" && STEP.test(run.step) ? run.step : null);
/** The step names still resting at `now`. */
const restingSteps = (rests, now) => Object.entries(rests ?? {}).filter(([, until]) => restingAt(until, now)).map(([step]) => step);

/** Rests `step` until `until`, or ends its rest when that is 0; rests that are over go. */
async function restStep(storage, step, until, now) {
  const rests = (await storage.get("rests")) ?? {};
  const kept = Object.fromEntries(restingSteps(rests, now).filter((name) => name !== step).map((name) => [name, rests[name]]));
  await storage.put("rests", until > now ? { ...kept, [step]: until } : kept);
}

/** What the next start says about rests: the gateway passes over the ones that rest. */
export async function fallbackAsk(storage, now = Date.now()) {
  const resting = restingSteps(await storage.get("rests"), now);
  return { ...(restingAt(await storage.get("fallbackUntil"), now) ? { fallback: true } : {}), ...(resting.length ? { resting } : {}) };
}

/** What a credential refresh says: the very sign-in the run started on, so it never gets another one's. */
export function refreshAsk(run) {
  return { ...(run?.fallback ? { fallback: true } : {}), ...(stepIn(run) ? { step: run.step } : {}) };
}

/** Whether the next run may start at once on another sign-in, because this one hit its limit. */
export function movesOn(run, result) {
  return hitLimit(result) && (stepIn(run) ? run.more === true : run?.environmentHealthyPeers === true);
}

/** A card's own harness that can't even start rests, so the retry goes to its fallback. */
export async function rest(storage, run, now = Date.now()) {
  if (stepIn(run)) return restStep(storage, run.step, now + FALLBACK_MS, now);
  if (run?.backup === true && run?.fallback !== true) await storage.put("fallbackUntil", now + FALLBACK_MS);
}

/** When a run's own step should rest until; 0 ends its rest, null changes nothing. The rules of `restAfter`. */
export function stepRestAfter(ended, now = Date.now()) {
  return restAfter({ backup: true }, ended, now);
}

/** Saves what a finished run means for the rest; true when the next runs are handed to the fallback. */
export async function restAfterRun(storage, run, ended, now = Date.now()) {
  if (stepIn(run)) {
    const until = stepRestAfter(ended, now);
    if (until !== null) await restStep(storage, run.step, until, now);
    return until !== null && until > 0 && run.more === true;
  }
  const until = restAfter(run, ended, now);
  if (until !== null) await storage.put("fallbackUntil", until);
  return until !== null && until > 0;
}
