import { helperCounts } from "../../../packages/shared/src/botRunErrors.cjs";

// Only finite helper counts and checked failure reasons leave the container (`helperCounts`). They never acknowledge mail or authorize a task.
export async function observe(storage, run, output) {
  const [status, ...lines] = output.split("\n");
  if (!run.unified) return status.trim();
  const update = {};
  const now = Date.now();
  for (const line of lines) {
    try {
      if (line.startsWith("helpers ")) {
        const counters = helperCounts({...JSON.parse(line.slice(8)), limit:run.helperLimit});
        if (counters) update.helperSample = {...counters, startedAt:run.startedAt, observedAt:now};
      }
    } catch { /* retain the previous valid sample */ }
  }
  // Losing telemetry must not hide the container exit or trigger a rerun.
  if (Object.keys(update).length) {
    try { await storage.put(update); } catch { /* try again next poll */ }
  }
  return status.trim();
}

export async function sampleFor(storage, startedAt) {
  const sample = await storage.get("helperSample");
  return sample && sample.startedAt === startedAt ? sample : undefined;
}
