/**
 * Sends a workspace object's queued changes to the control plane, oldest first (`mirrorOutbox.js`), one flush at a
 * time per object. `send(workspaceId, changes)` answers `{applied: seq[], skipped: ({seq, reason}|seq)[], stopped?}`:
 * what it took is dropped from the queue; what it did not take stays, and the flush reports `done: false` so the
 * caller retries later (the alarm, 30 s on). A throw keeps everything queued.
 *
 * A change skipped as `stopped` means the control plane keeps no copy of this workspace for now
 * (`files.tree-copy-stopped`, `functions/lib/nodes/treeCopyStop.ts`). For `COPY_STOPPED_MS` after that answer, changes
 * it would only skip are not sent: they are answered here the way it would answer them. One it still writes a record for
 * is sent as ever. After that time the next change is sent again, which is how a resumed copy is noticed; what was held
 * back until then stays out of the copy, like everything else skipped while it was stopped.
 */

const BATCH = 100;

/** How long one `stopped` answer is believed. */
export const COPY_STOPPED_MS = 60_000;
/** The control plane's word for a change it does not copy (`treeCopyStop.ts` `TREE_COPY_STOPPED`). */
const STOPPED = "stopped";

/**
 * Whether the control plane writes something for this change with its copy stopped: the audit line of a removed
 * account's grants, and of a trash, restore, move or visibility change a person asked for, with what follows the last
 * (`objectAccessMirror.ts`, `objectRowsMirror.ts`).
 */
const keepsRecord = ({ op, record }) => {
  // Send unknown operations until the control plane confirms they have no other side effects.
  if (op === "tree" || op === "access") return record?.audit !== undefined;
  return !["wrote", "adopt", "accessPending", "narrowBases"].includes(op);
};

const defaultLog = (event, fields) => console.log(JSON.stringify({ event, ...fields }));

/** Runs of consecutive queued changes that name the same workspace. */
function groupByWorkspace(items) {
  const groups = [];
  for (const item of items) {
    const last = groups[groups.length - 1];
    if (last && last.workspaceId === item.workspaceId) last.items.push(item);
    else groups.push({ workspaceId: item.workspaceId, items: [item] });
  }
  return groups;
}

/** Sends one group; returns `null` when every change in it was taken or refused, else why it was not. */
async function sendGroup(store, send, group, log, now) {
  const enabled = store.skipStoppedMirror === true;
  const stopped = enabled && store.mirror.copyStopped(group.workspaceId, now());
  const sending = stopped ? group.items.filter((item) => keepsRecord(item.change)) : group.items;
  let answer = {};
  if (sending.length > 0) {
    try {
      answer = await send(group.workspaceId, sending.map((item) => ({ seq: item.seq, ...item.change })));
    } catch {
      // A fixed reason only: a change's content never reaches a log.
      return "error";
    }
  }
  const applied = Array.isArray(answer?.applied) ? answer.applied : [];
  const skipped = (Array.isArray(answer?.skipped) ? answer.skipped : []).map((entry) => (typeof entry === "number" ? { seq: entry, reason: null } : entry));
  const taken = new Set([...applied, ...skipped.map((entry) => entry.seq)]);
  // Held back only up to the first change sent and not answered, so none is settled ahead of an earlier one.
  const unanswered = sending.find((item) => !taken.has(item.seq))?.seq ?? Infinity;
  const sent = new Set(sending);
  const held = group.items.filter((item) => !sent.has(item) && item.seq < unanswered).map((item) => item.seq);
  for (const seq of held) taken.add(seq);
  const run = typeof store.transact === "function" ? store.transact : (work) => work();
  run(() => {
    if (enabled && skipped.some((entry) => entry.reason === STOPPED)) store.mirror.noteCopyStopped(group.workspaceId, now() + COPY_STOPPED_MS);
    else if (enabled && applied.length > 0) store.mirror.noteCopyKept(group.workspaceId);
    // The stopped-access log keeps restrictions across pushes. Only moves also need the short-lived path history.
    const heldSet = new Set(held);
    const moves = group.items.filter(({ seq, change }) => heldSet.has(seq) && change.op === "tree").map(({ seq }) => seq);
    store.mirror.answered(group.items, applied, [...skipped, ...held.map((seq) => ({ seq, reason: STOPPED }))], now(), moves);
  });
  for (const entry of skipped) log("workspace_mirror_skipped", { seq: entry.seq, reason: entry.reason ?? null });
  if (held.length > 0) log("workspace_mirror_held", { changes: held.length });
  // Anything the control plane neither took nor refused (a stop, or an answer that names none of it) stays queued.
  if (group.items.every((item) => taken.has(item.seq))) return null;
  return answer?.stopped ? "stopped" : "unanswered";
}

async function drain(store, send, log, now) {
  for (;;) {
    const items = store.mirror.pending(BATCH);
    if (items.length === 0) return { done: true };
    for (const group of groupByWorkspace(items)) {
      const why = await sendGroup(store, send, group, log, now);
      if (why !== null) {
        store.mirror.noteFailure();
        log("workspace_mirror_failed", { workspaceId: group.workspaceId, reason: why, owed: store.mirror.count() });
        return { done: false };
      }
    }
  }
}

/**
 * One flush at a time per object: a second caller waits for the running flush, then drains whatever is left
 * itself. The running flush is kept on `store` in memory; a restart simply starts a new one from the queue.
 */
export async function flushMirror(store, send, log = defaultLog, now = Date.now) {
  while (store.mirrorRunning) {
    try {
      await store.mirrorRunning;
    } catch {
      // drain never rejects; this only guards a flush that has already ended.
    }
  }
  const run = (async () => {
    try {
      return await drain(store, send, log, now);
    } finally {
      if (store.mirrorRunning === run) store.mirrorRunning = null;
    }
  })();
  store.mirrorRunning = run;
  return await run;
}
