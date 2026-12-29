// SUPA-317: what a bot's box can start right now, light helpers and heavy slots, for `work budget`, the top of
// `work overview` and the dispatch check (brief projects/helper-classes-and-budgets/brief.md). The numbers come from
// the box's own lock script (`heavy-lock.sh --status`), so the readout and the locks count the same way.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** The hard cap on a bot's helpers (`MAX_HELPER_LIMIT`, packages/shared/src/botRunner.cjs). */
export const HARD_CAP = 20;
export const LIGHT_DEFINITION = "Light = reading or editing code, docs, reviews, directing, analysis, mail.";
export const HEAVY_DEFINITION = "Heavy = builds, typechecks, full test runs, installs, exports.";
/** Where the image installs the lock script (Dockerfile). */
const IMAGE_SCRIPT = "/usr/local/lib/heavy-lock/heavy-lock.sh";

/** The box's switch: on unless the runner sets HELPER_CLASSES to 0 (`scripts.js` `helperClassesOf`). */
export function helperClassesOn(value = process.env.HELPER_CLASSES) {
  return value !== "0";
}

/** Whether dispatch counts light helpers: helper classes on and the lock on (HEAVY_LOCK=0 turns every lock off). */
export function lightCounted(env = process.env) {
  return helperClassesOn(env.HELPER_CLASSES) && env.HEAVY_LOCK !== "0";
}

function lockScript(env) {
  if (env.HEAVY_LOCK_SCRIPT) return env.HEAVY_LOCK_SCRIPT;
  return existsSync(IMAGE_SCRIPT) ? IMAGE_SCRIPT : fileURLToPath(new URL("./heavy-lock.sh", import.meta.url));
}

/**
 * The box now, from the locks in `dir`: its size, live memory, light processes, heavy slots and waiters, and `fit`,
 * the helpers the bound allows beside the main run. `top` adds the five largest processes. Throws "Lock files" when the
 * lock files cannot be opened, so a dispatch is refused rather than counted wrong.
 */
export function boxStatus(dir, { top = false, env = process.env } = {}) {
  let text;
  try {
    text = execFileSync("bash", [lockScript(env), "--status", ...(top ? ["--top"] : [])], {
      env: { ...env, HEAVY_LOCK_FILE: join(dir, "heavy.lock") }, encoding: "utf8", timeout: 10_000, stdio: ["ignore", "pipe", "pipe"],
    });
  } catch {
    throw Error("Lock files");
  }
  const status = { top: [] };
  for (const line of text.split("\n")) {
    const at = line.indexOf("=");
    if (at < 1) continue;
    const name = line.slice(0, at);
    const value = line.slice(at + 1);
    if (name === "top") {
      const [mib, ...comm] = value.split(" ");
      if (/^\d+$/.test(mib)) status.top.push({ name: comm.join(" ").slice(0, 40), mib: Number(mib) });
    } else status[name] = /^\d+(\.\d+)?$/.test(value) ? Number(value) : value;
  }
  if (!Number.isSafeInteger(status.box_mib) || !Number.isSafeInteger(status.fit)) throw Error("Lock files");
  return status;
}

/** Light helpers the bot may have running now: what the bound allows, its helper limit and the hard cap. */
export function lightCap(status, helperLimit) {
  return Math.max(0, Math.min(status.fit, helperLimit, HARD_CAP));
}

const gib = (mib) => (Math.round((mib / 1024) * 10) / 10).toFixed(1);
const boxGiB = (mib) => String(Math.round(mib / 1024));

/** Light helpers the box has room for now, by the same count a dispatch is held to; null where that isn't counted or can't be read. */
export function roomIn(dir, state, helperLimit, env = process.env) {
  if (!lightCounted(env)) return null;
  try { return Math.max(0, lightCap(boxStatus(dir, { env }), helperLimit) - runningGroups(dir, state)); } catch { return null; }
}

/** The words a dispatch past the light count is refused with. */
export function lightFull(status, running, cap) {
  const why = status.counted_slots > 0 ? " while a heavy command runs" : "";
  return `Light helpers full (${running} of ${cap}${why}). Wait for a helper to finish, then dispatch.`;
}

/**
 * `work budget`: the box, live memory and its largest processes, light helpers running and free, heavy slots in use
 * and free, and the two definitions. `running` is the dispatched helpers still running (the main run is not one).
 * With helper classes off, the flat count of before.
 */
export function budgetText(status, { helperLimit, running, classes = true, buildLimit = 3 }) {
  const lines = [`Box: ${status.label} (${boxGiB(status.box_mib)} GiB, ${status.vcpu} vCPU)`];
  if (status.free_known === 1) {
    const used = Math.max(0, status.mem_mib - status.free_mib);
    const top = status.top.length ? " Largest: " + status.top.map((p) => `${p.name} ${p.mib} MiB`).join(", ") + "." : "";
    lines.push(`Memory now: ${gib(status.mem_mib)} GiB total, ${gib(used)} GiB used, ${gib(status.free_mib)} GiB free.${top}`);
  } else lines.push("Memory now: unknown on this box.");
  if (!classes) {
    lines.push(`Helpers: ${running} of ${helperLimit} running; at most ${buildLimit} on code steps at once, and one heavy command at a time on this box.`);
    return lines.join("\n");
  }
  const cap = lightCap(status, helperLimit);
  const free = Math.max(0, cap - running);
  lines.push(`Light helpers: ${running} of ${cap} running, ${free} free. ${LIGHT_DEFINITION}`);
  const slotsFree = Math.max(0, status.slots - status.held);
  const waiting = status.waiters > 0 ? `, ${status.waiters} waiting` : "";
  lines.push(`Heavy slots: ${status.held} of ${status.slots} in use, ${slotsFree} free${waiting}. ${HEAVY_DEFINITION}`);
  return lines.join("\n");
}

/** The image's `light-run` (Dockerfile): starts a helper when the box's bound allows one more light process (SUPA-317). */
export const LIGHT_RUN = "/usr/local/lib/heavy-lock/light-run";

/**
 * The program and arguments a helper starts with: through `light-run` with the group's light lock when the image has it
 * and helper classes and the lock are on (it passes straight through otherwise), else bash as before.
 */
export function helperSpawnOf(command, group, env = process.env, lightRun = env.LIGHT_RUN || LIGHT_RUN) {
  const shell = ["bash", ["-c", "exec " + command]];
  if (env.HELPER_CLASSES === "0" || env.HEAVY_LOCK === "0" || !Number.isSafeInteger(group) || !existsSync(lightRun)) return shell;
  return [lightRun, ["helper-" + group, "bash", "-c", "exec " + command]];
}

/** Dispatched groups whose helper has not reported yet: the light helpers this run has running or starting. */
export function runningGroups(dir, state) {
  const groups = new Set();
  for (const job of Object.values(state?.jobs ?? {})) {
    if (job.dispatch && job.status === "claimed" && !existsSync(join(dir, "helper-" + job.group + ".json"))) groups.add(job.group);
  }
  return groups.size;
}

/** `work budget`: the box, its live memory, and the light helpers and heavy slots free now. */
export function budgetFor(dir, state, limits, env = process.env) {
  return budgetText(boxStatus(dir, { top: true, env }), {
    helperLimit: state?.helperLimit ?? limits.helperLimit, running: runningGroups(dir, state), classes: helperClassesOn(env.HELPER_CLASSES), buildLimit: limits.buildLimit,
  });
}

/** `work overview` as printed: the budget's lines first, then one row a line. A budget that fails never hides the rows. */
export function overviewFor(dir, rows, state, limits, env = process.env) {
  let top;
  try { top = budgetFor(dir, state, limits, env); } catch { top = "Budget unavailable: run /tmp/botrun/work budget."; }
  return top + "\n[" + rows.map((row) => JSON.stringify(row)).join(",\n") + "]";
}
