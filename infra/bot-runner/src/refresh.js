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
 *
 * Each run has grants of its own: a refresh leaves the token before it live
 * to its hour, and the run's end names every grant it was given (`grantsOf`).
 *
 * A refresh that failed is tried again after `REFRESH_RETRY_MS`, not a whole REFRESH_MS later: the gateway mints before it
 * can refuse, so a refused refresh has usually ended the run's own token already (Forge, 2026-12-24, was locked out of
 * its mail for 45 minutes by one busy answer). After the last try the bot's person is told, once a day, and the run is
 * asked for again only at the usual REFRESH_MS. A refusal that was decided (the limit, a paused bot) is not tried again.
 */
import { egressPlan, withGithubProps } from "./egressPlan.js";
import { OPENROUTER_HOST } from "./openRouter.js";

// Late in the grant's hour on purpose: minting again replaces the grant's token on its one row (`botRunGrants.ts`), so a
// swap the container did not take would cut Context off at once; this late, that costs at most the hour's last minutes.
export const REFRESH_MS = 50 * 60 * 1000;

/** The most grants a run names at its end, as the gateway takes them; an older one has expired by itself. */
const MAX_GRANTS = 8;

/** The grants `run` was given, by the names the gateway gave them (`run.grant`, a token's hash): its start's, then each refresh's. */
export function grantsOf(run, answer = null) {
  const held = Array.isArray(run?.grants) ? run.grants : [run?.grant];
  return [...held, answer?.run?.grant].filter((each) => typeof each === "string" && each !== "").slice(-MAX_GRANTS);
}

/** The waits before each new try after a failed refresh; then it is given up and told (`gaveUp`). */
export const REFRESH_RETRY_MS = [1, 2, 4, 8, 15].map((minutes) => minutes * 60 * 1000);
/**
 * The refusals a new try can get past: Context could not be reached, or could not sign the bot in at that moment. A
 * busy workspace object can also fail the card read ("workspace busy") or the environment note read ("no
 * environment"); the run started with both, so at a refresh either one is the moment, not a decision
 * (2026-12-25: Tex Worker and Torvalds each lost one refresh to a busy @supa and were never tried again).
 */
const PASSING_SKIPS = new Set(["no grant", "not bound", "repository unavailable", "workspace busy", "models unread", "no environment"]);

/** Whether a refresh that answered `answer` and swapped `swapped` hosts left the run without fresh credentials for a reason that may pass. */
export function refreshFailed(answer, { swapped }) {
  if (swapped > 0) return false;
  return typeof answer?.skip === "string" ? PASSING_SKIPS.has(answer.skip) : true;
}

/** Whether the quick tries are used up: `tries` counts the failed ones in a row. True of each later one too, so a mail that could not be sent is sent then. */
export const gaveUp = (tries) => tries > REFRESH_RETRY_MS.length;

/** Whether `run` is due for fresh credentials at `now`. */
export function refreshDue(run, now = Date.now()) {
  // A run with no hosts to swap is never refreshed: asking mints a new grant, which ends the run's own token at once
  // (2026-12-18: two runs started before this shipped lost Context at their first refresh, with nothing swapped).
  if (!Array.isArray(run?.injectHosts) || run.injectHosts.length === 0) return false;
  const at = Number(run?.secretsAt ?? run?.startedAt);
  return Number.isFinite(at) && at > 0 && now - at >= (REFRESH_RETRY_MS[Number(run.refreshTries) - 1] ?? REFRESH_MS);
}

/**
 * The inject intercepts to register again from a fresh `/runner/start` answer, for `run`: only hosts the run's own
 * first plan injected, from an answer for the same harness. An empty list when nothing should change. The model may
 * differ: a card moved to another model mid-run still signs the running harness in the same way, and refusing it left
 * every running run without fresh credentials until it ended (2026-12-25: nine bots moved from Opus to Sonnet at
 * 16:29Z, and every refresh after that swapped nothing).
 */
export function refreshedInjects(run, answer, count = null, github = {}) {
  const fresh = answer?.run;
  if (!fresh || typeof fresh !== "object" || fresh.harness !== run.harness) return [];
  const hosts = new Set(Array.isArray(run.injectHosts) ? run.injectHosts : []);
  if (hosts.size === 0) return [];
  // An OpenRouter key names the model, companies and price its run started with, so it is replaced only by one of the same
  // kind: never by an environment's own secret for that host, which names none and would send the run's notes anywhere.
  // A picked model's key stays for the whole run. A DeepSeek card's names the same ones every time.
  // The GitHub hosts keep their routing props: a fresh inject without them replaces the working api.github.com and
  // github.com handlers with ones that call no runner object.
  return egressPlan(fresh, count).intercepts.filter((each) => each.kind === "inject" && hosts.has(each.host) &&
    (each.host !== OPENROUTER_HOST || (keyKind(each) !== "picked" && keyKind(each) === run.openRouterKey)))
    .map((each) => withGithubProps(each, github));
}

/** What an inject for OpenRouter is: a DeepSeek card's key, a picked model's, or null for an environment's own secret. */
const keyKind = ({ props }) => (props?.openRouter === undefined ? null : props.openRouter === true ? "deepseek" : "picked");

/** The kind of OpenRouter key a run starts with, kept as its `openRouterKey`. */
export const openRouterKeyIn = (plan) => plan.intercepts.filter((each) => each.kind === "inject" && each.host === OPENROUTER_HOST).map(keyKind)[0] ?? null;

/** Registers `injects` on the running `box` again: registering a host again replaces its handler. */
export function registerInjects(box, injects, github = {}) {
  for (const intercept of injects) box.route(withGithubProps(intercept, github));
  return injects.length;
}

/** `{swapped, failed}`: the injects registered on a running box, or the error's name when registering threw. */
export function swapInjects(box, injects, github = {}) {
  try {
    return { swapped: injects.length && box.running ? registerInjects(box, injects, github) : 0, failed: null };
  } catch (error) {
    return { swapped: 0, failed: String(error?.name ?? "Error").slice(0, 40) };
  }
}
