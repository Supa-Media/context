/**
 * The tree's write ops over a workspace object: `ws.write.trash`, `ws.write.restore` and `ws.write.erase`. `treeOps.js` makes each move
 * in the object's rows; this module judges the caller first, with the audience's rules as `serve.js` `judgeFor` holds
 * them, and turns the answer into the op's `{answer, change, narrows}` (`writeOps.js`).
 *
 * Neither waits for the mirror (decided by the owner, 2026-11-03). Share links, websites and the console's search
 * resolve a path through Convex's rows, so for up to the mirror's lag they may still serve a note just trashed, to
 * people who could open it a moment earlier: nobody gains access, and the trash answers inside the 0.1 s bar. A
 * restore puts a note back only where it was. Judgement is by the caller's own scope, groups and user id, never by a value the caller sends about
 * itself beyond those: the gateway resolved them.
 */

import { canSee, effectiveVisibility, withoutOwnFolder } from "../privacy/engine.js";
import { namedForChange } from "../privacy/rowAccess.js";
import { judgingSet } from "./accessWrite.js";
import { judgeFor } from "./serve.js";
import { updateMoveVis } from "./moveLog.js";
import { noteErasedBots } from "./botStores.js";
import { eraseThreads } from "./threadRetention.js";
import { coverAbove, trashCovers } from "./trashCovers.js";
import { rulesOfTrashed } from "./trashList.js";
import { TRASH_ROOT, treeOps } from "./treeOps.js";
import { trashMovers } from "./trashMovers.js";
import { keepRulesOfRestored, pinRestored } from "./trashRules.js";
import { WriteBatchStopped, WriteOpRefused } from "./writeRefusal.js";

/** `.context/trash/<stamp>` for a trash key at `to` (`.context/trash/<stamp>/<path>`). */
const stampFolderOf = (to) => to.split("/").slice(0, 3).join("/");
/** Whether `path` is a stamp folder of the trash itself (`.context/trash/<stamp>`), not a thing inside one. */
const isStampFolder = (path) => path.startsWith(`${TRASH_ROOT}/`) && !path.slice(TRASH_ROOT.length + 1).includes("/");

const MAX_TEXT = 1024;
const MAX_FILES = 1000;
const text = (value) => typeof value === "string" && value !== "" && value.length <= MAX_TEXT && !value.includes("\0");
const optional = (value, check) => value === undefined || check(value);
const groupList = (value) => Array.isArray(value) && value.every((group) => typeof group === "string");
const under = (path, folder) => path === folder || path.startsWith(`${folder}/`);

/** The caller's judge over the object's rules: `sees(path)`, as `serve.js` judges a read. Refuses a scope it does not know.
 *  A bot's own folder is its run's to read, so no trash, restore or move is judged with it (`engine.js` `withoutOwnFolder`). */
export function judgeOf(ctx, body) {
  if (body.scope !== "private" && body.scope !== "team") throw new WriteOpRefused("a write names its scope: private or team");
  const groups = Array.isArray(body.groups) ? [...withoutOwnFolder(new Set(body.groups))] : body.groups;
  return judgeFor(ctx.rows, { scope: body.scope, groups, audience: "member", userId: body.userId ?? null }, ctx.members ?? null);
}

/** Refusals are `treeOps`' reasons, named as the wire names them (`NOT_FOUND`, `HIDDEN`, `CHANGED`, `INVALID`, `TAKEN`...). */
export function refused(reason) {
  const answer = { ok: false, code: reason.reason.toUpperCase(), ...(reason.currentEtag ? { currentEtag: reason.currentEtag } : {}) };
  return { answer, change: null, narrows: false };
}

const NOT_FOUND = Object.freeze({ answer: Object.freeze({ ok: false, code: "NOT_FOUND" }), change: null, narrows: false });

/** The mirror's change for a tree move: the moved row by id, the folders it stood up, and the ids it removed. */
export function treeChange(moved, folders, removed, audit = null, trash = true) {
  const clocks = [moved.at, ...folders.map((folder) => folder.at), ...removed.map((entry) => entry.at)];
  return {
    op: "tree",
    record: {
      moves: [moved],
      folders: folders.map((folder) => ({ id: folder.id, noteId: folder.noteId, path: folder.path, role: folder.role, at: folder.at })),
      removed,
      trash,
      // Who asked, so the control plane writes their audit line as its own trash and restore do.
      ...(audit === null ? {} : { audit }),
    },
    objectAt: clocks.reduce((latest, at) => Math.max(latest, at), 0),
  };
}

/** The audit line's actor, for a call that named the person it acts for; none for a call that acts for nobody. */
export const auditOf = (body, action, files) => (typeof body.userId === "string" ? { actorUserId: body.userId, action, files } : null);

/** `ws.write.trash`: moves a file or folder into the trash, judged as the caller sees it now. */
function trash(ctx, body) {
  if (!text(body.path)) throw new WriteOpRefused("a trash names its path");
  if (!optional(body.expectedEtag, text)) throw new WriteOpRefused("an expected etag is text");
  if (!optional(body.plannedFiles, (value) => Array.isArray(value) && value.length <= MAX_FILES && value.every(text))) {
    throw new WriteOpRefused("planned files are a list of paths");
  }
  if (!optional(body.sealsChatHomes, (value) => typeof value === "boolean")) throw new WriteOpRefused("sealsChatHomes is a boolean");
  if (!optional(body.groups, groupList)) throw new WriteOpRefused("groups are a list of names");
  if (!optional(body.userId, (value) => value === null || text(value))) throw new WriteOpRefused("a user id is text");
  const judge = judgeOf(ctx, body);

  // A folder with an access setting stays when its last note is trashed: the setting is what the note comes back to.
  const tokens = new Set((ctx.access?.set()?.rows ?? []).filter((row) => row.kind === "folder").map((row) => row.token));
  const cover = coverAbove(ctx, body.path, tokens);
  const result = treeOps(ctx.sql, { keepsFolder: (row) => tokens.has(row.note_id ?? row.id) }).trash({
    path: body.path,
    now: ctx.now,
    expectedEtag: body.expectedEtag,
    plannedFiles: body.plannedFiles,
    judge: (path) =>
      judge.sees({ path }) && namedForChange(effectiveVisibility(path, judge.parsed.rules, judge.parsed.overrides), judge.clearance.scope, judge.clearance.names),
  });
  if (!result.ok) return refused(result);
  const { moved, folders, removed, count, to } = result;
  // Who moved it, kept in the same transaction as the move (`trashMovers.js`): the Trash list says whose it is.
  trashMovers(ctx.sql).put(stampFolderOf(to), { trash: to, userId: typeof body.userId === "string" ? body.userId : null });
  // And the folder it was read by, which a restore holds it to (`trashCovers.js`).
  if (cover !== null) trashCovers(ctx.sql).put(to, cover);
  return {
    answer: { ok: true, to, count, at: moved.at },
    change: treeChange(moved, folders, removed, auditOf(body, "trash", count)),
    narrows: false,
  };
}

/**
 * `ws.write.restore`: moves a note or folder out of the trash to `to`. The caller must see `to`, the name it returns
 * to: a note it could not see at its old name is not its to bring back. Rows are judged at the names they will take
 * (the trash path maps onto `to`), by the rules as they stood when it was trashed (`rulesOfTrashed`, as the Trash
 * list judges it), and again once it is back, by the rules it then has. What would be read by more people than those
 * rules say is made private on its own row, as a move that narrows is.
 */
function restore(ctx, body) {
  if (!text(body.from)) throw new WriteOpRefused("a restore names its trash path");
  if (!text(body.to)) throw new WriteOpRefused("a restore names its destination");
  if (!optional(body.sealsChatHomes, (value) => typeof value === "boolean")) throw new WriteOpRefused("sealsChatHomes is a boolean");
  if (!optional(body.groups, groupList)) throw new WriteOpRefused("groups are a list of names");
  if (!optional(body.userId, (value) => value === null || text(value))) throw new WriteOpRefused("a user id is text");
  // A trashed name comes back where it came from (`.context/trash/<stamp>/<name>`), never anywhere else: a restore
  // elsewhere would be a move out of the trash that no rule judged, and could set a private note under a team folder.
  const origin = /^\.context\/trash\/[^/]+\/(.+)$/.exec(body.from);
  if (origin === null || origin[1] !== body.to) return { ...NOT_FOUND };
  const judge = judgeOf(ctx, body);
  if (judge.parsed === null) return { ...NOT_FOUND };
  const stamp = stampFolderOf(body.from);
  const trashed = { trash: body.from, path: body.to, kind: ctx.rows.byPath(body.from)?.kind ?? "file" };
  const { as, lost } = rulesOfTrashed(ctx.sql, judge.parsed, stamp, trashed);
  const sees = (path) => canSee(path, judge.clearance.scope, as.rules, as.overrides, judge.clearance.names);
  if (!sees(body.to)) return { ...NOT_FOUND };

  const { from, to } = body;
  const named = (path) => (under(path, from) ? `${to}${path.slice(from.length)}` : path);
  const result = treeOps(ctx.sql).restore({
    from,
    to,
    now: ctx.now,
    judge: (path) => sees(named(path)),
  });
  if (!result.ok) return refused(result);
  const { moved, folders, removed, count, files, rows } = result;
  const set = judgingSet(ctx);
  const kept = keepRulesOfRestored(ctx, { from, to, rows }, set);
  const pinned = pinRestored(ctx, { path: to, as, lost }, set);
  // The rules a restored thing is read by settle after its row moved: keep what they say on its log row.
  if (result.logSeq > 0) updateMoveVis(ctx.sql, result.logSeq);
  if (ctx.rows.byPath(stamp) === null) trashCovers(ctx.sql).drop(stamp);
  // Thrown, so the move and its rules roll back together.
  const now = judgeOf(ctx, body);
  if (files.some((file) => !now.sees({ path: file.to }))) throw new WriteBatchStopped({ ...NOT_FOUND.answer });
  const change = treeChange(moved, folders, removed, auditOf(body, "restore", count));
  return {
    answer: { ok: true, count, at: moved.at },
    // The setting goes to the mirror first, so nothing there reads the row without it.
    changes: pinned === null ? [change] : [pinned, change],
    narrows: false,
    ...(kept || pinned !== null ? { rules: true } : {}),
  };
}

/** Rows one erase page removes, with room for the emptied folders above. */
export const ERASE_PAGE = 400;

/** What an erase may name: a stamp folder in the trash, or Context's old copies (all of them, or a name in them). */
const ERASABLE = /^(?:\.context\/trash\/[^/]+|\.context\/old-copies(?:\/.+)?)$/;

/**
 * `ws.write.erase`: removes for good a stamp folder in the trash (`.context/trash/<stamp>`) or what sits in Context's
 * old copies, a page of at most `ERASE_PAGE` rows at a time (`more` says another page is owed). It is a background
 * job's, called by the control plane with the gateway secret (emptying the trash when its days are up, the owner's
 * delete of hidden copies), so there is no caller to judge: what it may name is the judgement. It answers each removed
 * file's note id and storage key, which the bucket half still deletes, and waits for the mirror: the rows are gone.
 * `docs/decisions/storage-and-credentials/background-tree-writers.md`.
 */
function erase(ctx, body) {
  if (!text(body.path) || !ERASABLE.test(body.path) || body.path.split("/").includes("..")) {
    throw new WriteOpRefused("an erase names a stamp folder in the trash or a name in the old copies");
  }
  const result = treeOps(ctx.sql).remove({ path: body.path, now: ctx.now, limit: ERASE_PAGE });
  if (!result.ok) return refused(result);
  const { removed, files, more } = result;
  // A bot whose card is gone for good loses its chats too, on the alarm (`botStores.js`).
  noteErasedBots(ctx.sql, files, ctx.now);
  eraseThreads(ctx.sql, files);
  // A stamp folder erased for good takes its mover record with it. It goes with the last page, the folder with it.
  if (!more && isStampFolder(body.path)) {
    trashMovers(ctx.sql).drop(body.path);
    trashCovers(ctx.sql).drop(body.path);
  }
  return {
    answer: { ok: true, count: removed.length, more, files: files.map(({ noteId, storageKey }) => ({ noteId, storageKey })) },
    change: {
      op: "tree",
      record: { moves: [], folders: [], removed, trash: true, erase: true },
      objectAt: removed.reduce((latest, entry) => Math.max(latest, entry.at), 0),
    },
    narrows: true,
  };
}

/** The tree write ops by name, merged into `WRITE_OPS` (`writeOps.js`). */
export const TREE_WRITE_OPS = Object.freeze({
  "ws.write.trash": trash,
  "ws.write.restore": restore,
  "ws.write.erase": erase,
});
