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
        const raw = JSON.parse(line.slice(8));
        const counters = helperCounts({...raw, limit:run.helperLimit});
        if (counters) update.helperSample = {...counters, ...ledgerErrors(raw), startedAt:run.startedAt, observedAt:now};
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

// Passes where the pool could not read its ledger (`helperPool.mjs`): a count and the error's name only.
export function ledgerErrors(value) {
  const count = value?.snapshotErrors;
  if (!Number.isSafeInteger(count) || count <= 0) return {};
  const name = value.snapshotError;
  return {snapshotErrors:count, ...(typeof name === "string" && /^[A-Za-z]{1,40}$/.test(name) ? {snapshotError:name} : {})};
}
