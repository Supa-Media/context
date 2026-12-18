/**
 * A run's credentials are short-lived: the Context grant the control plane mints lasts 60 minutes, and the bots' GitHub
 * App token one hour. A run lasts up to two hours (`ledger.js` RUN_SECONDS), so its second hour used to go on with
 * both refused ("Bad credentials", Context 401: Workhorse, 2026-12-18, pushes, PRs and Context writes stopped at about
 * 70 minutes and the bot parked after three unfinished runs).
 *
 * While a run goes on, the runner asks the gateway's `/runner/start` again, as it did to start, every REFRESH_MS. The
 * answer is checked as a start's is (the card, its spend against its limit, its credential), and only the secrets for
 * hosts this run already injects are replaced: a refresh never widens the run's network or adds a host. A different
 * harness or model, a skip or no answer changes nothing; the old values stay until they expire.
 */
import { egressPlan } from "./egressPlan.js";

// Late in the grant's hour on purpose: minting again replaces the grant's token on its one row (`botRunGrants.ts`), so a
// swap the container did not take would cut Context off at once; this late, that costs at most the hour's last minutes.
export const REFRESH_MS = 50 * 60 * 1000;

/** Whether `run` is due for fresh credentials at `now`. */
export function refreshDue(run, now = Date.now()) {
  // A run with no hosts to swap is never refreshed: asking mints a new grant, which ends the run's own token at once
  // (2026-12-18: two runs started before this shipped lost Context at their first refresh, with nothing swapped).
  if (!Array.isArray(run?.injectHosts) || run.injectHosts.length === 0) return false;
  const at = Number(run?.secretsAt ?? run?.startedAt);
  return Number.isFinite(at) && at > 0 && now - at >= REFRESH_MS;
}

/**
 * The inject intercepts to register again from a fresh `/runner/start` answer, for `run`: only hosts the run's own
 * first plan injected, from an answer for the same harness and model. An empty list when nothing should change.
 */
export function refreshedInjects(run, answer) {
  const fresh = answer?.run;
  if (!fresh || typeof fresh !== "object" || fresh.harness !== run.harness || fresh.model !== run.model) return [];
  const hosts = new Set(Array.isArray(run.injectHosts) ? run.injectHosts : []);
  if (hosts.size === 0) return [];
  return egressPlan(fresh).intercepts.filter((each) => each.kind === "inject" && hosts.has(each.host));
}

/** Registers `injects` on the running `container` again: registering a host again replaces its handler. */
export function registerInjects(container, exports, injects) {
  for (const intercept of injects) {
    const handler = exports.InjectSecrets({ props: intercept.props });
    if (intercept.protocol === "https") container.interceptOutboundHttps(intercept.host, handler);
    else container.interceptOutboundHttp(intercept.host, handler);
  }
  return injects.length;
}

/** `{swapped, failed}`: the injects registered on a running container, or the error's name when registering threw. */
export function swapInjects(container, exports, injects) {
  try {
    return { swapped: injects.length && container.running ? registerInjects(container, exports, injects) : 0, failed: null };
  } catch (error) {
    return { swapped: 0, failed: String(error?.name ?? "Error").slice(0, 40) };
  }
}
