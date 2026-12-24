/**
 * A bot's kept workspace (`projects/bot-runner`, SUPA-208, the environments brief's piece 4): when a run ends its
 * container's filesystem is kept as a Cloudflare container snapshot, and the next run starts from it, so a bot carries
 * long work on in `~/work` with its Claude Code session history (`~/.claude/projects`).
 *
 * - **Which image.** Snapshots need the `durable_object` scheduling policy, where a container starts from a named
 *   image, `ctx.container.images.base`: a digest-pinned reference that changes with every new build of the
 *   Dockerfile. That reference is the image version: a snapshot is restored only on the image it was taken on, and
 *   one taken on an older image is dropped (Cloudflare ties a snapshot to its image). Nothing to bump by hand. Under
 *   the `default` policy there are no named images, nothing is kept, and a container starts as it always did.
 *   The image is noted when the container starts (`boxImage`), not when it is kept: a deploy during a run changes
 *   `images.base` but not the box, which still has the old image's programs. Kept under the new name, that box came
 *   back with files the new code doesn't find (2026-12-23, SUPA-325: two bots' runs ended at once). It is not kept.
 * - **Credential cleanup.** Before a snapshot the sweep (`scripts.js` `sweepCommand`) deletes `/tmp/botrun` (the MCP
 *   config, prompt and output), temporary files and known credential paths, and refuses when
 *   the run's own check found one of the run's secrets written under the bot's home (`secretCheckScript`).
 * - **Reset** drops the handle (`dropWorkspace`). Cloudflare offers no delete from a Worker, so the snapshot itself
 *   is left unreachable (only its id restores it) until its 30-day expiry.
 *
 * Kept in Durable Object storage as `workspace: {snapshot: {id}, image, at}`. No Cloudflare import, so it is tested in
 * node with the container mocked (`test/workspace.test.mjs`).
 */

import { AGY_USER, BOT_USER, HOME, PATH, cleanCommand, sweepCommand } from "./scripts.js";
import { SNAPSHOT_MS, STEP_MS, within } from "./within.js";
import { dropThreads } from "./threadKeeper.js";

import { IMAGE, INSTANCE, boxFor, imageOf, freshOptions } from "./container.js";
export { IMAGE, INSTANCE, boxFor, imageOf, freshOptions };

export const RESTORE_FAILED = "Started fresh: the kept workspace couldn't be restored.";

const READY_TRIES = 10;
const READY_MS = 1000;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** What `/status` shows: whether a workspace is kept and since when; never its handle or image. */
export function workspaceOf(kept) {
  return valid(kept) ? { kept: true, at: Number.isFinite(kept.at) ? kept.at : null } : { kept: false, at: null };
}

function valid(kept) {
  return kept !== null && typeof kept === "object" && typeof kept.snapshot?.id === "string" && kept.snapshot.id !== "" && typeof kept.image === "string";
}

async function ready(container, sleep) {
  for (let i = 0; i < READY_TRIES; i += 1) {
    try {
      if (container.running && (await (await container.exec(["true"], { stdout: "ignore", stderr: "ignore" })).exitCode) === 0) return true;
    } catch {
      // Not up yet, or the restore failed: tried again, then given up.
    }
    await sleep(READY_MS);
  }
  return false;
}

/** Whether the running box is known to be of the image a container would start from now (a deploy may have come since). */
export async function boxIsCurrent(container, storage) {
  const image = imageOf(container);
  return image !== null && (await storage.get("boxImage")) === image;
}

/**
 * Starts the run's container: from the kept workspace when it was taken on this image, otherwise fresh. A restore
 * that fails is destroyed, its snapshot dropped, and a fresh container started; `note` says so for the bot's status.
 * `beforeStart(container)` runs before each `start()` (outbound intercepts are registered there). A container already
 * running is left as it is.
 */
export async function openWorkspace(container, storage, { enableInternet = true, instance = INSTANCE, beforeStart = async () => {}, sleep = wait } = {}) {
  if (container.running) return { restored: false, note: null };
  const image = imageOf(container);
  if (image === null) await storage.delete("boxImage");
  else await storage.put("boxImage", image);
  const kept = (await storage.get("workspace")) ?? null;
  if (image !== null && valid(kept) && kept.image === image) {
    try {
      await beforeStart(container);
      container.start({ containerSnapshot: { id: kept.snapshot.id }, instance, enableInternet });
      if (await ready(container, sleep)) return { restored: true, note: null };
    } catch {
      // Falls through to a fresh start.
    }
    if (container.running) await container.destroy().catch(() => null);
    await storage.delete("workspace");
    await beforeStart(container);
    container.start(freshOptions(container, { enableInternet }, instance));
    return { restored: false, note: RESTORE_FAILED };
  }
  // Taken on another image (or unreadable): it can never be restored here.
  if (kept !== null) await storage.delete("workspace");
  await beforeStart(container);
  container.start(freshOptions(container, { enableInternet }, instance));
  return { restored: false, note: null };
}

/**
 * Keeps the ended run's workspace: sweeps it, snapshots it, and stores the handle with its image. Nothing is kept
 * under the default policy, after a reset made while the run went on (`startedAt` before it), when the sweep refuses,
 * or when the snapshot fails; the last clean workspace then stays. Best effort: a run is never failed by it.
 */
export async function keepWorkspace(container, storage, { startedAt = 0, now = Date.now(), harness, report = () => {} } = {}) {
  const image = imageOf(container);
  const skip = why => {
    report("cleanCredentials", "skipped", why);
    report("keepWorkspace", "skipped", why);
    return { kept: false, why };
  };
  if (!container.running || image === null) return skip("unsupported");
  const droppedAt = (await storage.get("workspaceDroppedAt")) ?? null;
  if (Number.isFinite(droppedAt) && startedAt <= droppedAt) return skip("reset");
  if (!(await boxIsCurrent(container, storage))) return skip("old_image");
  report("cleanCredentials", "started", "sweeping");
  let swept;
  try {
    const clean = cleanCommand(harness);
    if (clean !== null) {
      swept = await within(container.exec(clean, { user: AGY_USER, env: { PATH, HOME }, stdout: "ignore", stderr: "ignore" }).then((p) => p.exitCode), STEP_MS, "clean");
      if (swept === 0) {
        swept = await within(container.exec(sweepCommand(harness), { user: BOT_USER, env: { PATH, HOME }, stdout: "ignore", stderr: "ignore" }).then((p) => p.exitCode), STEP_MS, "sweep");
      }
    } else {
      swept = await within(container.exec(sweepCommand(harness), { user: BOT_USER, env: { PATH, HOME }, stdout: "ignore", stderr: "ignore" }).then((p) => p.exitCode), STEP_MS, "sweep");
    }
  } catch {
    // A failed exec gives no evidence that credentials were removed.
  }
  if (swept !== 0) {
    report("cleanCredentials", "failed", swept === 3 ? "secret_check" : "sweep_failed");
    report("keepWorkspace", "skipped", "cleanup_failed");
    return { kept: false, why: swept === 3 ? "secret" : "sweep" };
  }
  report("cleanCredentials", "ok", "clean");
  report("keepWorkspace", "started", "saving");
  try {
    const snapshot = await within(container.snapshotContainer({}), SNAPSHOT_MS, "snapshot");
    if (typeof snapshot?.id !== "string" || snapshot.id === "") throw Error("Missing snapshot handle");
    await storage.put("workspace", { snapshot: { id: snapshot.id }, image, at: now });
    report("keepWorkspace", "ok", "saved");
    return { kept: true };
  } catch {
    report("keepWorkspace", "failed", "snapshot_failed");
    return { kept: false, why: "snapshot" };
  }
}

/** Reset: the bot's next run starts fresh, and a run going on now keeps nothing when it ends. */
export async function dropWorkspace(storage, now = Date.now()) {
  const dropped = valid((await storage.get("workspace")) ?? null);
  await storage.delete("workspace");
  // A box kept warm (`warm.js`) is the same workspace still running: the next run starts fresh instead.
  await storage.delete("warm");
  await storage.put("workspaceDroppedAt", now);
  // The old threads and their conversations are part of what the bot kept (`threadKeeper.js`).
  await dropThreads(storage);
  return { ok: true, dropped };
}
