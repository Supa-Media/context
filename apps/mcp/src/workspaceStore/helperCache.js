// agent_cache_floor applies to all paid computer agents in this workspace.
// Older workspaces can keep their helper-only setting until they opt in.
import { nextWindow } from "../../../../packages/shared/src/cacheWindow.cjs";
export { nextWindow };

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
  if (patch.cacheStop) patch.stoppedAt = machines.now();
  machines.update(runId, patch);
  return patch.cacheStop ?? null;
}

// Deliver only after the transaction. A failed notification cannot turn a
// settled receipt back into an uncertain charge or re-open the run's access.
export async function stopAgent(store, runId, cacheStop) {
  const { machines, machineSockets } = store;
  const run = machines.run(runId);
  if (!run?.cacheStop || run.state === "ended") return;
  const event = run.kind === "helper" && !run.turn ? "helper_cache_stop" : "turn_cache_stop";
  console.log(JSON.stringify({ event, runId, ...cacheStop }));
  try {
    const sent = machineSockets.send(run.machineId, { type: "cancel", runId, reason: "stopped" });
    if (sent) return await machineSockets.stopping(runId);
  } catch { /* Already fenced. Finish offline like a normal cancellation. */ }
  machines.end(runId, { outcome: "cancelled", error: "cancelled while offline" });
}
