/**
 * The box's side of what threads wait on (`waits.mjs`): which ended threads still wait, how each wait ended, and the
 * runner's look at GitHub. The coordinator's loop is the only one that ends a wait; the runner only signals it.
 */
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { lookAt, waitOf } from "./waits.mjs";

/** Whether this run's threads may wait this way: only a coordinator's, whose loop and runner see to it. */
export const waitsOn = (env = process.env) => env.THREAD_WAITS === "1" && env.COORDINATOR === "1";

const OVER = "thread-waits-over";
/** How a thread's wait ended ("passed", "failed", "long", or "settled" when the coordinator did not wait for it), or null. */
export function overOf(dir, group) {
  try { return readFileSync(join(dir, OVER, String(group)), "utf8"); } catch { return null; }
}
export function endWait(dir, group, how) {
  mkdirSync(join(dir, OVER), { recursive: true });
  const file = join(dir, OVER, String(group));
  if (existsSync(file)) return;
  writeFileSync(file + ".tmp", how);
  renameSync(file + ".tmp", file);
}

/** The ended threads that still wait, by group number: `Map(group, endedAt)`. */
export function heldIn(dir) {
  let threads = [];
  try { threads = JSON.parse(readFileSync(join(dir, "threads.json"), "utf8")).threads; } catch { /* no thread yet */ }
  const held = new Map();
  for (const each of threads) {
    const group = String(each?.id ?? "").slice(2);
    if (each?.waits && each.endedAt && existsSync(join(dir, `helper-${group}.json`)) && overOf(dir, group) === null) held.set(group, each.endedAt);
  }
  return held;
}

/** Waits `held` (Map group→endedAt) to settle: absent from this snapshot, and already ended before it was read. */
export function settledGroups(held, threads, readAt) {
  return [...held].filter(([group, since]) => since <= readAt && !threads.some((t) => t.id === "t-" + group)).map(([group]) => group);
}

if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const waits = JSON.parse(process.env.LOOKS ?? "[]").map(({ kind, which }) => waitOf(kind, which)).filter(Boolean);
  console.log(JSON.stringify({ over: [...await lookAt(waits)] }));
}
