// agent_cache_floor applies to all paid computer agents in this workspace.
// Older workspaces can keep their helper-only setting until they opt in.
import { nextWindow } from "../../../../packages/shared/src/cacheWindow.cjs";
export { nextWindow };

/** A helper stopped this far before its deadline leaves Tex time to read the limit and start part + 1 (30 s tick, >60 s read check). */
const RESUME_DEADLINE_MS = 180 * 1000;
/** At most this many earlier cache-stopped parts in a job; the next stop stays today's terminal cache-stop notice. */
const MAX_RESUMES = 2;
/** Tex's MAX_PARTS; past it Tex does not continue a thread. */
const MAX_PARTS = 200;
/** The Assign schema's brief limit (`machineProtocol.schema.json`). */
const BRIEF_MAX = 32_000;

/** Whether a cache-stopped helper run may be continued by Tex in a fresh part with saved work. */
function resumable(store, run, at, helper) {
  if (!helper || typeof run.session !== "string" || run.session === "") return false;
  if (!Number.isSafeInteger(run.part) || run.part >= MAX_PARTS) return false;
  if (!Number.isSafeInteger(run.deadline) || run.deadline - at <= RESUME_DEADLINE_MS) return false;
  const earlier = store.machines.runsOfJob(run.jobId).filter((other) => other.runId !== run.runId && other.cacheStopped);
  return earlier.length < MAX_RESUMES;
}

// Called once on the pending -> settled transition. Closing login admission and
// recording why are atomic with the charge. Late receipts still settle.
export function trackAgent(store, runId, use) {
  const { machines } = store;
  const run = machines.run(runId);
  if (!run || run.state === "ended" || run.stoppedAt !== undefined) return null;
  const bots = store.areaRoutines?.bots;
  const helper = use.part === "helper" && run.kind === "helper" && !run.turn;
  const floor = bots?.agentCacheFloor?.() ?? (helper ? bots?.helperCacheFloor?.() : null);
  const patch = nextWindow(run.cacheWindow, use, floor);
  if (!patch) return null;
  if (patch.cacheStop) {
    const at = machines.now();
    patch.stoppedAt = at;
    if (resumable(store, run, at, helper)) {
      patch.cacheStopped = { ...patch.cacheStop, at };
      delete patch.cacheStop;
    }
  }
  machines.update(runId, patch);
  const stop = patch.cacheStop ?? patch.cacheStopped;
  return stop ? { calls: stop.calls, percent: stop.percent } : null;
}

// Deliver only after the transaction. A failed notification cannot turn a
// settled receipt back into an uncertain charge or re-open the run's access.
export async function stopAgent(store, runId, reason) {
  const { machines, machineSockets } = store;
  const run = machines.run(runId);
  const stop = run?.cacheStop ?? run?.cacheStopped;
  if (!stop || run.state === "ended") return;
  // Only the gateway's own cache stop may turn a cancelled end into `limit`.
  if (run.cacheStopped) machines.update(runId, { cacheStopCancel: true });
  const event = run.kind === "helper" && !run.turn ? "helper_cache_stop" : "turn_cache_stop";
  console.log(JSON.stringify({ event, runId, calls: stop.calls, percent: stop.percent }));
  try {
    const sent = machineSockets.send(run.machineId, { type: "cancel", runId, reason: "stopped" });
    if (sent) return await machineSockets.stopping(runId);
  } catch { /* Already fenced. Finish offline like a normal cancellation. */ }
  machines.end(runId, run.cacheStopped
    ? { outcome: "limit", session: run.session ?? null, error: "cancelled while offline" }
    : { outcome: "cancelled", error: "cancelled while offline" });
}

/** The most recent earlier part of the same helper job and bot, when it was cache-stop-stopped by the gateway. */
export function priorCacheStopped(machines, { jobId, part, askerId, bot }) {
  if (typeof jobId !== "string" || !Number.isSafeInteger(part) || part <= 1) return null;
  const earlier = machines.runsOfJob(jobId)
    .filter((run) => run.kind === "helper" && !run.turn && run.askerId === askerId && (run.bot ?? null) === (bot ?? null) && Number.isSafeInteger(run.part) && run.part < part)
    .sort((a, b) => b.part - a.part || (b.startedAt ?? 0) - (a.startedAt ?? 0));
  const prior = earlier[0] ?? null;
  return prior?.cacheStopped ? prior : null;
}

/** The next part's brief with a bounded saved-work recap from the stopped part appended. */
export function withSavedWork(brief, prior) {
  const base = typeof brief === "string" ? brief : "";
  const stop = prior.cacheStopped ?? {};
  const header = `Context stopped the earlier part for low prompt cache use after ${stop.calls} calls (${stop.percent}% cached over the last 10 calls). You are continuing the same work in a fresh, smaller context.`;
  const footer = "Check the working folder/repository and your notes for changes already made before repeating work; do not repeat finished steps.";
  const steps = (Array.isArray(prior.steps) ? prior.steps : []).slice(-40).map((step) => {
    const tool = String(step?.tool ?? "").slice(0, 200);
    const action = step?.action === null || step?.action === undefined ? "" : ` ${String(step.action).slice(0, 200)}`;
    const target = step?.target === null || step?.target === undefined ? "" : ` ${String(step.target).slice(0, 200)}`;
    return `- ${tool}${action}${target}`;
  });
  const said = (Array.isArray(prior.said) ? prior.said : [])
    .filter((line) => line?.kind !== "thinking" && typeof line?.text === "string" && line.text !== "")
    .slice(-30)
    .map((line) => `- ${line.text.slice(0, 500)}`);
  const budget = BRIEF_MAX - base.length - 2;
  const build = (keepSteps, keepSaid) => [
    header,
    ...(keepSteps > 0 ? ["", "Earlier steps (most recent last):", ...steps.slice(-keepSteps)] : []),
    ...(keepSaid > 0 ? ["", "Earlier last words:", ...said.slice(-keepSaid)] : []),
    "", footer,
  ].join("\n");
  let keepSteps = steps.length;
  let keepSaid = said.length;
  if (budget <= 0 || build(keepSteps, keepSaid).length > budget) {
    let recap = build(keepSteps, keepSaid);
    while (recap.length > budget && (keepSteps > 0 || keepSaid > 0)) {
      if (keepSteps > 0) keepSteps -= 1;
      else keepSaid -= 1;
      recap = build(keepSteps, keepSaid);
    }
    if (recap.length > budget) return { brief: base, steps: 0, said: 0 };
    return { brief: base === "" ? recap : `${base}\n\n${recap}`, steps: keepSteps, said: keepSaid };
  }
  return { brief: base === "" ? build(keepSteps, keepSaid) : `${base}\n\n${build(keepSteps, keepSaid)}`, steps: keepSteps, said: keepSaid };
}
