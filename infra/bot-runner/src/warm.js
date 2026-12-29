/**
 * A warm container (Dev, 2026-12-21: "let's keep it warm for 1 hour please"): a bot whose card sets `warm_minutes`
 * keeps its container running that long after a run ends, so its next run skips the container start and the workspace
 * restore. Every run step still runs: the grant, authentication, pulls and setup, and the bot itself.
 *
 * Parking is only after the run's workspace was swept and kept (`keepWorkspace`), so what stays running is the same
 * clean filesystem a snapshot holds. Then:
 * - the run's grant ends (`/runner/end`) as for any run;
 * - every process of the bot's user is killed, so nothing is left running in the warm box;
 * - each host the run injected a secret for is registered again without the secret (`AllowHost`), so no
 *   credential stays reachable from the box while it waits;
 * - a root-owned marker with a fresh id is written, and the id kept in storage with the run's network shape.
 *
 * The next run reuses the box only when it is still running, its marker matches (a box started since, for a sign-in
 * or a probe, has none), it is within its minutes, and the new run's network is exactly the parked one (the same
 * intercepts and internet setting, the same size), and no deploy has changed the image since the box started. Its own intercepts are then registered on the live box, replacing
 * the parked ones. Anything else destroys the box and starts as a cold run does.
 *
 * Kept in Durable Object storage as `warm: {id, until, shape}`. No Cloudflare import, so it is tested in node with the
 * container mocked (`test/warm.test.mjs`).
 */
import { registerEgress, withGithubProps } from "./egressPlan.js";
import { boxIsCurrent, openWorkspace } from "./workspace.js";
import { STEP_MS, within } from "./within.js";

export const MAX_WARM_MINUTES = 60;
const ROOT = "0:0";
const MARKER = "/run/botrun-warm";

/** The card's warm minutes as the run carries them: a whole number from 0 to 60, else 0. */
export function warmMinutesOf(value) {
  return Number.isInteger(value) && value > 0 && value <= MAX_WARM_MINUTES ? value : 0;
}

/** What must match for a warm box to take a run: the intercepts by host, the internet setting and the box size. */
export function shapeOf(plan, instance) {
  const hosts = plan.intercepts.map((each) => `${each.kind}:${each.protocol}:${each.host}`).sort();
  return JSON.stringify({ internet: plan.enableInternet === true, instance, hosts });
}

const markerCommand = (id) => ["bash", "-c", `umask 077; printf '%s' "$1" > ${MARKER}`, "warm", id];
const checkCommand = (id) => ["bash", "-c", `[ "$(cat ${MARKER} 2>/dev/null)" = "$1" ]`, "warm", id];
// Through /proc, since the image has no procps: every process the bot's user owns, then a check that none is left.
// A zombie (State: Z) is already dead and holds nothing; only its parent can clear it, so it is not counted. Nor is
// PID 1: the image's own `sleep infinity` (Dockerfile `USER bot`), which runs as the bot's user, holds nothing, and as
// the container's init ignores every signal (2026-12-22: every park was refused with processes_left because of it).
export const KILL = 'mine() { for p in /proc/[0-9]*; do [ "$p" != /proc/1 ] && [ "$(stat -c %u "$p" 2>/dev/null)" = 1000 ] && ! grep -qs "^State:[[:space:]]*Z" "$p/status" && echo "${p#/proc/}"; done; }';
const killCommand = () => ["bash", "-c", `${KILL}; for i in 1 2 3; do mine | xargs -r kill -KILL 2>/dev/null; sleep 1; [ -z "$(mine)" ] && exit 0; done; exit 1`];

async function exitOf(container, command) {
  return within(container.exec(command, { user: ROOT, stdout: "ignore", stderr: "ignore" }).then((p) => p.exitCode), STEP_MS, "warm");
}

/**
 * Parks the ended run's box for `run.warmMinutes`: `{parked: true}`, or `{parked: false, why}` when it can't (the caller
 * then destroys it as before, and logs why). `kept` is `keepWorkspace`'s answer: a workspace that wasn't swept clean
 * is never kept warm.
 */
export async function park(container, storage, run, kept, now = Date.now(), github = {}) {
  const minutes = warmMinutesOf(run?.warmMinutes);
  const no = (why) => ({ parked: false, why });
  if (minutes === 0) return no("off");
  if (kept?.kept !== true) return no("not_kept");
  if (!container.running || typeof run.shape !== "string") return no("no_box");
  try {
    if ((await exitOf(container, killCommand())) !== 0) return no("processes_left");
    for (const host of Array.isArray(run.injectHosts) ? run.injectHosts : []) {
      const allow = { kind: "allow", protocol: "https", host, props: { host, protocol: "https" } };
      container.route(withGithubProps(allow, github));
    }
    const id = crypto.randomUUID();
    if ((await exitOf(container, markerCommand(id))) !== 0) return no("marker");
    const until = now + minutes * 60 * 1000;
    await container.setInactivityTimeout(minutes * 60 * 1000);
    await storage.put("warm", { id, until, shape: run.shape });
    return { parked: true };
  } catch (error) {
    return no(String(error?.name ?? "Error").slice(0, 40));
  }
}

/**
 * Opens the run's box: the warm one when it may take this run, otherwise as a cold run does (any running box
 * destroyed first, since intercepts are registered before a start). `{restored, warm, note}`.
 */
export async function openBox(container, storage, plan, instance, now = Date.now(), github = {}) {
  const warm = (await storage.get("warm")) ?? null;
  await storage.delete("warm");
  if (container.running && warm !== null && warm.until > now && warm.shape === shapeOf(plan, instance) && (await boxIsCurrent(container, storage))) {
    try {
      if ((await exitOf(container, checkCommand(warm.id))) === 0) {
        registerEgress(container, plan, github);
        return { restored: true, warm: true, note: null };
      }
    } catch {
      // Falls through to a cold start.
    }
  }
  if (container.running) await container.destroy().catch(() => null);
  if (container.running) throw Error("Previous container still running");
  const opened = await openWorkspace(container, storage, { enableInternet: plan.enableInternet, instance, beforeStart: async () => registerEgress(container, plan, github) });
  return { ...opened, warm: false };
}

/** How long a restarted object keeps its running box: a parked one its remaining minutes, else `fallbackMs`. */
export function aliveMsOf(warm, fallbackMs, now = Date.now()) {
  return warm && Number.isFinite(warm.until) && warm.until > now ? warm.until - now : fallbackMs;
}
