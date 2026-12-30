/**
 * Dispatch for the `ws.write.*` calls (`writeOps.js`). An op runs in one storage transaction with the change it makes
 * queued for the mirror in that same transaction, so a change is queued if and only if it landed. A narrowing op
 * answers only once the mirror has the change (else 503 `MIRROR_PENDING`: the change stays queued); any other op
 * schedules a flush and answers.
 */

import { liveRowByPath } from "./rowsByPath.js";
import { objectRowId } from "./treeOps.js";
import { WorkspaceRowRefused } from "./rows.js";
import { WRITE_OPS, WriteOpRefused } from "./writeOps.js";
import { WriteBatchStopped } from "./writeRefusal.js";
import { committed } from "./committed.js";
import { settleCopies } from "./pageCopies.js";

const WORKSPACE_ID = /^[A-Za-z0-9_-]+$/;

/** The writes whose answer carries its own time (`took`) and its durable-write wait (`commit`). */
const TIMED_OPS = new Set(["ws.write.move", "ws.write.moveMany"]);

export const isWriteOp = (op) => typeof op === "string" && op.startsWith("ws.write.");

/**
 * Run one write op in a storage transaction, queuing each change it makes for the mirror in that same transaction.
 * Throws `WriteOpRefused` for a call the op refuses. Also run by a call that writes bytes first (`createNote.js`).
 */
export function runWriteOp(store, handler, fields, now = Date.now(), mintId = objectRowId) {
  const result = store.transact(() => {
    const ctx =
      {
        rows: store.rows,
        sql: store.sql,
        members: store.members ?? null,
        access: store.access ?? null,
        handles: store.handles ?? null,
        pageCopies: store.pageCopies ?? null,
        mirrorPending: () => store.mirror.pending(1).length > 0,
        lastList: (token, kind) => store.mirror.lastList?.(token, kind) ?? new Map(),
        lastPut: (kind, id) => store.mirror.lastPut?.(kind, id) === true,
        now,
        lookupLive: (path) => liveRowByPath(store.sql, path),
        mintId,
      };
    const result = settled(ctx, handler(ctx, fields));
    // An op that makes more than one change (a move and its narrowing) hands them over in order as `changes`.
    for (const change of changesOf(result)) store.mirror.enqueue(fields.workspaceId, change, now);
    return result;
  });
  // Committed: the app's live tree hears of it here, once for every write op, as it does of a row pushed in
  // (`serve.js`). The object is the tree's only source while it serves it, so a write it is not told of stays drawn.
  treeChanged(store, result);
  return result;
}

/**
 * The object's side of a timed answer's trip (2026-11-04: a move's trip ran 30 to 60 ms past the object's own time,
 * with nothing saying where): when the call began here and when its answer left (`arrived`, `answered`, epoch ms on
 * the object's clock), how long it took to reach the op (`before`), and whether the instance was cold or its alarm was
 * running. The gateway puts them beside its own send and receive times. Numbers and flags only.
 */
function timesOf(timing, started) {
  const arrived = typeof timing?.arrived === "number" && Number.isFinite(timing.arrived) ? timing.arrived : null;
  if (arrived === null) return {};
  return {
    arrived,
    answered: Date.now(),
    before: Math.max(0, started - arrived),
    ...(timing.cold === true ? { cold: true } : {}),
    ...(timing.alarm === true ? { alarm: true } : {}),
    // An alarm that began after the call arrived, before its answer left: it shares the object's one thread with the
    // call's last steps, and the object's clock does not move while either computes, so its time shows only as legs.
    ...(typeof timing.alarmsNow === "function" && timing.alarmsNow() > (timing.alarmsBefore ?? 0) ? { alarmDuring: true } : {}),
  };
}

/**
 * An op's result with what it did to the originals of converted pages (`pageCopies.js`): a further change for each one
 * closed with its note, and in the answer how many could not be (`originals`), which `ws.write.originals` names.
 */
function settled(ctx, result) {
  if (result.answer?.ok !== true) return result;
  const { changes, open } = settleCopies(ctx, changesOf(result));
  if (changes.length === 0 && open === 0 && result.names === undefined) return result;
  return {
    ...result,
    answer: { ...result.answer, ...(open > 0 ? { originals: open } : {}), ...(result.names === undefined ? {} : { paths: result.names() }) },
    ...(changes.length === 0 ? {} : { changes: [...changesOf(result), ...changes], rules: true }),
  };
}

const changesOf = (result) => result.changes ?? (result.change ? [result.change] : []);
const ancestorsOf = (path) => path.split("/").slice(0, -1).map((_, index, parts) => parts.slice(0, index + 1).join("/"));

/**
 * Every path a landed change named, before and after: a move's both ends, the folders it stood up, the note it
 * adopted or wrote. A change that removed rows (folders a move emptied, an erase) names only their ids, and every
 * row it removed sits above a path it moved, so their ancestors are listed again too.
 */
export function pathsOfChange(change) {
  const record = change?.record ?? {};
  const paths = [];
  for (const move of record.moves ?? []) paths.push(move.from, move.to);
  for (const folder of record.folders ?? []) paths.push(folder.path);
  if (typeof record.path === "string") paths.push(record.path);
  const named = paths.filter((path) => typeof path === "string" && path !== "");
  if ((record.removed ?? []).length > 0) named.push(...named.flatMap(ancestorsOf));
  return named;
}

/**
 * The files the landed `changes` moved, made or took away, as `{kind, from?, to?}`, for the list of what changed
 * (`treeChanges.js`): the paths alone do not say whether a file or a folder went. A save moves nothing (its row
 * reported itself), nor does an empty folder made. `null` for a change this cannot describe.
 */
export function movesOfChange(changes) {
  const moves = [];
  for (const change of changes) {
    const record = change?.record ?? {};
    if (change?.op === "wrote") continue;
    if (change?.op === "adopt" && typeof record.path === "string") moves.push({ kind: "file", to: record.path });
    else if (change?.op === "tree" && Array.isArray(record.moves)) moves.push(...record.moves.map(({ kind, from, to }) => ({ kind, from, to })));
    else return null;
  }
  return moves;
}

/** Tell the tree's watchers what a committed op changed; never the op's failure. */
function treeChanged(store, result) {
  if (typeof store.onTreeChange !== "function") return;
  // New rules re-judge everything a socket shows (`ws.write.access`), as after a push's rules.
  // `renamed` either way: a move that carried rules with it may still have taken other notes out of reach (`treeHead.js`).
  const renamed = changesOf(result).flatMap((landed) => (Array.isArray(landed?.record?.moves) ? landed.record.moves : []));
  // `touched`: rows an op wrote that no mirror change names (`arrangeWrites.js`).
  const named = [...changesOf(result).flatMap(pathsOfChange), ...(result.touched ?? [])];
  const change = result.rules === true ? { paths: null, rules: true, renamed } : { paths: [...new Set(named)], rules: false, moves: movesOfChange(changesOf(result)), renamed };
  if (change.paths !== null && change.paths.length === 0) return;
  try {
    store.onTreeChange(change);
  } catch {
    // The watcher catches up on its next change; the write has landed.
  }
}

/**
 * `store` is the object's `ready()` store: `{rows, sql, transact, mirror, flushMirror, mirrorSoon}`.
 * `now` is the object's clock for the change. `timing` is what the object's `fetch` saw of this call before it got
 * here: `arrived` (its clock when the call began), `cold` (the first call this instance answered), `alarm` (its
 * alarm was running then) and `alarmsBefore`/`alarmsNow()` (alarms begun by then, and now), so a timed answer can say where a trip's time went outside the op (`objectMove.js`).
 */
export async function serveWrites(store, op, fields, now = Date.now(), mintId = objectRowId, timing = {}) {
  const started = Date.now();
  const handler = Object.hasOwn(WRITE_OPS, op) ? WRITE_OPS[op] : null;
  if (handler === null) return Response.json({ error: "unknown_op" }, { status: 400 });
  if (typeof fields.workspaceId !== "string" || fields.workspaceId.length > 64 || !WORKSPACE_ID.test(fields.workspaceId)) {
    return Response.json({ error: "bad_call" }, { status: 400 });
  }
  try {
    // The object belongs to one workspace: the first call that names one pins it, any other is refused (as every op does).
    store.rows.pinWorkspace(fields.workspaceId);
  } catch (error) {
    if (error instanceof WorkspaceRowRefused) return Response.json({ error: "refused", message: error.message }, { status: 422 });
    throw error;
  }
  let outcome;
  try {
    outcome = runWriteOp(store, handler, fields, now, mintId);
  } catch (error) {
    if (error instanceof WriteOpRefused) return Response.json({ error: "refused", message: error.message }, { status: 422 });
    // A batch that stopped at one item: everything it had moved rolled back, and the answer names the item.
    if (error instanceof WriteBatchStopped) return Response.json(error.answer);
    throw error;
  }
  if (outcome.narrows) {
    const flushed = await store.flushMirror();
    // The change landed and stays queued; its answer goes back beside the code, for a caller that must keep what it
    // says (an erase's files, which the bucket half deletes).
    if (!flushed.done) return Response.json({ ok: false, code: "MIRROR_PENDING", answer: outcome.answer }, { status: 503 });
  } else if (outcome.change || outcome.changes?.length > 0) {
    // The alarm is set before the answer leaves: set after the durable-write wait below, it is a second write the
    // output gate holds the answer for, unseen by `commit` (2026-11-04: a move's trip ran ~25 ms past its own time).
    await store.mirrorSoon();
  }
  if (TIMED_OPS.has(op) && outcome.answer?.ok === true) {
    // A move's own time and its wait for durable writes (`createNote.js` `committed`), for the move's timings: the
    // answer waits for those writes anyway (the output gate), so waiting here adds nothing.
    // Without a way to wait for its writes (a test's store) the object's clock does not move, so it says nothing.
    const commit = await committed(store);
    if (commit !== null) return Response.json({ ...outcome.answer, took: Date.now() - started, commit, ...timesOf(timing, started) });
  }
  return Response.json(outcome.answer);
}
