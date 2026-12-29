// agent_cache_floor applies to all paid computer agents in this workspace.
// Older workspaces can keep their helper-only setting until they opt in.
// Five calls to warm up, then ten input-bearing answers in settlement order.
export function nextWindow(previous, tokens, setting) {
  if (typeof setting !== "number" && !(typeof setting === "string" && /^[0-9]{1,3}$/.test(setting))) return null;
  const floor = Number(setting);
  if (!Number.isInteger(floor) || floor < 1 || floor > 100) return null;
  const fresh = tokens.fresh + tokens.cacheWrite;
  const total = fresh + tokens.cacheRead;
  if (!total) return null;
  const calls = (previous?.calls ?? 0) + 1;
  const recent = [...(previous?.recent ?? []).slice(-9), [tokens.cacheRead, total]];
  const cacheWindow = { calls, recent };
  if (calls < 15) return { cacheWindow };
  let read = 0, input = 0, misses = 0;
  for (const [cached, size] of recent) {
    read += cached;
    input += size;
    if (cached * 100 < floor * size) misses++;
  }
  if (input - read < 250000 || misses < 5 || read * 100 >= floor * input) return { cacheWindow };
  return { cacheWindow, cacheStop: { calls, percent: Math.floor(read * 100 / input) } };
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
