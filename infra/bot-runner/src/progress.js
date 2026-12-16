import { helperCounts } from "../../../packages/shared/src/botRunErrors.cjs";

// The workspace is untrusted. Only finite counts and bounded, opaque hashes
// leave the container. These hints never acknowledge mail or authorize a task.
function blocks(value, now) {
  return Array.isArray(value) ? value.slice(0,512).filter(row =>
    Array.isArray(row) && row.length === 2 && typeof row[0] === "string" &&
    /^[a-f0-9]{24}$/.test(row[0]) && Number.isSafeInteger(row[1]) &&
    row[1] > now && row[1] <= now + 86400000) : [];
}

export async function previousBlocks(storage) {
  return JSON.stringify(blocks(await storage.get("blocked"), Date.now()));
}

export async function observe(storage, run, output) {
  const [status, ...lines] = output.split("\n");
  if (!run.unified) return status.trim();
  const update = {};
  const now = Date.now();
  for (const line of lines) {
    try {
      if (line.startsWith("blocked ")) update.blocked = blocks(JSON.parse(line.slice(8)), now);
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
