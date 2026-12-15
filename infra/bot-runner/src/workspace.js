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
 * - **No secret is kept.** Before a snapshot the sweep (`scripts.js` `sweepCommand`) deletes `/tmp/run` (the MCP
 *   config, prompt and output), every temporary file and every file a harness keeps a credential in, and refuses when
 *   the run's own check found one of the run's secrets written under the bot's home (`secretCheckScript`).
 * - **Reset** drops the handle (`dropWorkspace`). Cloudflare offers no delete from a Worker, so the snapshot itself
 *   is left unreachable (only its id restores it) until its 30-day expiry.
 *
 * Kept in Durable Object storage as `workspace: {snapshot: {id}, image, at}`. No Cloudflare import, so it is tested in
 * node with the container mocked (`test/workspace.test.mjs`).
 */

import { BOT_USER, HOME, PATH, sweepCommand } from "./scripts.js";

/** The image's name in `wrangler.jsonc` (`containers[].images`). */
export const IMAGE = "base";
/** The instance size, given at start under the `durable_object` policy (the default policy's `instance_type`). */
export const INSTANCE = "standard-1";
export const RESTORE_FAILED = "Started fresh: the kept workspace couldn't be restored.";

const READY_TRIES = 10;
const READY_MS = 1000;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The image this object's containers start from, or null under the default scheduling policy. */
export function imageOf(container) {
  let images;
  try {
    images = container?.images;
  } catch {
    return null;
  }
  const image = images?.[IMAGE];
  return typeof image === "string" && image !== "" ? image : null;
}

/** `start()`'s options for a fresh container: the named image and size where the policy has them. */
export function freshOptions(container, extra = {}) {
  const image = imageOf(container);
  return image === null ? { ...extra } : { image, instance: INSTANCE, ...extra };
}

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

/**
 * Starts the run's container: from the kept workspace when it was taken on this image, otherwise fresh. A restore
 * that fails is destroyed, its snapshot dropped, and a fresh container started; `note` says so for the bot's status.
 * `beforeStart(container)` runs before each `start()` (outbound intercepts are registered there). A container already
 * running is left as it is.
 */
export async function openWorkspace(container, storage, { isolated = false, enableInternet = true, beforeStart = async () => {}, sleep = wait } = {}) {
  if (isolated) {
    if (container.running) throw Error("Expected an empty container");
    await beforeStart(container);
    container.start(freshOptions(container, { enableInternet }));
    return { restored: false, note: null };
  }
  if (container.running) return { restored: false, note: null };
  const image = imageOf(container);
  const kept = (await storage.get("workspace")) ?? null;
  if (image !== null && valid(kept) && kept.image === image) {
    try {
      await beforeStart(container);
      container.start({ containerSnapshot: { id: kept.snapshot.id }, instance: INSTANCE, enableInternet });
      if (await ready(container, sleep)) return { restored: true, note: null };
    } catch {
      // Falls through to a fresh start.
    }
    if (container.running) await container.destroy().catch(() => null);
    await storage.delete("workspace");
    await beforeStart(container);
    container.start(freshOptions(container, { enableInternet }));
    return { restored: false, note: RESTORE_FAILED };
  }
  // Taken on another image (or unreadable): it can never be restored here.
  if (kept !== null) await storage.delete("workspace");
  await beforeStart(container);
  container.start(freshOptions(container, { enableInternet }));
  return { restored: false, note: null };
}

/**
 * Keeps the ended run's workspace: sweeps it, snapshots it, and stores the handle with its image. Nothing is kept
 * under the default policy, after a reset made while the run went on (`startedAt` before it), when the sweep refuses,
 * or when the snapshot fails; the last clean workspace then stays. Best effort: a run is never failed by it.
 */
export async function keepWorkspace(container, storage, { startedAt = 0, now = Date.now() } = {}) {
  const image = imageOf(container);
  if (!container.running || image === null) return { kept: false, why: "unsupported" };
  const droppedAt = (await storage.get("workspaceDroppedAt")) ?? null;
  if (Number.isFinite(droppedAt) && startedAt <= droppedAt) return { kept: false, why: "reset" };
  try {
    const swept = await (await container.exec(sweepCommand(), { user: BOT_USER, env: { PATH, HOME }, stdout: "ignore", stderr: "ignore" })).exitCode;
    if (swept !== 0) return { kept: false, why: swept === 3 ? "secret" : "sweep" };
    const snapshot = await container.snapshotContainer({});
    if (typeof snapshot?.id !== "string" || snapshot.id === "") return { kept: false, why: "snapshot" };
    await storage.put("workspace", { snapshot: { id: snapshot.id }, image, at: now });
    return { kept: true };
  } catch {
    return { kept: false, why: "snapshot" };
  }
}

/** Reset: the bot's next run starts fresh, and a run going on now keeps nothing when it ends. */
export async function dropWorkspace(storage, now = Date.now()) {
  const dropped = valid((await storage.get("workspace")) ?? null);
  await storage.delete("workspace");
  await storage.put("workspaceDroppedAt", now);
  return { ok: true, dropped };
}
