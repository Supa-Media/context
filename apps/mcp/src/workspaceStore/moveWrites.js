/**
 * `ws.write.move`: a move or rename made in the workspace object in one transaction, with the access narrowing the
 * move needs (`accessMove.js` `narrowForMoves`) written first in the same transaction and mirrored first.
 *
 * Every move is decided here; none is sent anywhere else. A folder doing a job takes the job with it, on its row, and
 * its twin in the Archive follows it (`archiveTwinMoves.js`). Refused by name (`moveDecisions.js`), each with the
 * words to show: `OWN_FOLDER`, one of the folders a job keeps by name (the Inbox's, Tex's or the data folder's own),
 * and `TWIN`, a name that differs from a neighbour's only by case, or a top-level name whose job another folder does.
 * `NOT_READY` is a workspace whose access rules are not held here yet: nothing moved, and asking again is right.
 *
 * `trash: true` is the one hidden move a caller may ask for by name: hiding a note among the old copies
 * (`.context/old-copies/...`). The trash itself is `ws.write.trash`. A hidden move changes nobody's access, so it is
 * not narrowed.
 *
 * `archive: {root, roots}` in place of `to` archives `from`: the object names the destination itself, under the folder
 * doing the Archive's job as this reader sees it, or else `root` (the rules' archive), at the first free numbered name,
 * so an archive is one trip with no `jobs` ask before it. It answers `NO_ARCHIVE` with neither, `ARCHIVED` for a note
 * already under the job's folder or any of `roots`, `HIDDEN_DESTINATION` for a destination the caller could not see,
 * and `to` beside an ok answer. `merge: true` beside them is the app's archive of a folder whose place in Archive is
 * already a folder: its contents move into the one there, a taken note numbered, as the control plane's archive does
 * (`archivePath`, `mergeInto`), and `moves` names each move made. Where the place's folder is there under another case,
 * that folder is used.
 *
 * Like an access write, a move does not wait for the mirror (`WAIT_FOR_MIRROR`, the owner's 0.1 s call): readers still
 * on Convex's rows may show the old place for the mirror's round trip.
 */

import { judgingSet, keepRules, WAIT_FOR_MIRROR } from "./accessWrite.js";
import { narrowForMoves } from "./accessMove.js";
import { auditOf, judgeOf, refused, treeChange } from "./treeWrites.js";
import { OLD_COPIES_ROOT, treeOps } from "./treeOps.js";
import { updateMoveVis } from "./moveLog.js";
import { WriteBatchStopped, WriteOpRefused } from "./writeRefusal.js";
import { folderJobsAnswer } from "./jobsAnswer.js";
import { folderVisibleAtScope } from "./listing.js";
import { followTwins, twinsToFollow } from "./archiveTwinMoves.js";
import { nameTwin, ownFolderRefusal, twinRefusal } from "./moveDecisions.js";
import { archiveDestination, numberedName } from "../../../../packages/shared/src/archiveMirror.cjs";

const MAX_TEXT = 1024;
const text = (value) => typeof value === "string" && value !== "" && value.length <= MAX_TEXT && !value.includes("\0");
const optional = (value, check) => value === undefined || check(value);
const groupList = (value) => Array.isArray(value) && value.every((group) => typeof group === "string");
const under = (path, folder) => path === folder || path.startsWith(`${folder}/`);
const parentOf = (path) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");

const answerOnly = (code, said) => ({ answer: { ok: false, code, ...(said === undefined ? {} : { said }) }, change: null, narrows: false });

/**
 * `ws.write.move`: `{from, to | archive, expectedEtag?, trash?, scope, groups?, userId?, sealsChatHomes?}`. Also each
 * item of `ws.write.moveMany` (`moveManyWrites.js`), in that op's one transaction.
 */
export function move(ctx, body) {
  const archiving = body.archive !== undefined;
  if (!text(body.from) || (archiving ? body.to !== undefined : !text(body.to))) throw new WriteOpRefused("a move names where from and where to");
  if (archiving && !archiveAsk(body.archive)) throw new WriteOpRefused("an archive names its root and roots");
  if (!optional(body.expectedEtag, text)) throw new WriteOpRefused("an expected etag is text");
  if (!optional(body.trash, (value) => typeof value === "boolean")) throw new WriteOpRefused("trash is a boolean");
  if (archiving && body.trash === true) throw new WriteOpRefused("an archive is not a hidden move");
  if (!optional(body.sealsChatHomes, (value) => typeof value === "boolean")) throw new WriteOpRefused("sealsChatHomes is a boolean");
  if (!optional(body.groups, groupList)) throw new WriteOpRefused("groups are a list of names");
  if (!optional(body.userId, (value) => value === null || text(value))) throw new WriteOpRefused("a user id is text");
  const trash = body.trash === true;
  // The only hidden place a move may name is the old copies; the trash has its own op.
  if (trash && !body.to.startsWith(`${OLD_COPIES_ROOT}/`)) throw new WriteOpRefused("a hidden move goes among the old copies");
  const judge = judgeOf(ctx, body);
  const ops = treeOps(ctx.sql);
  return archiving ? archiveTo(ctx, body, judge, ops) : moveTo(ctx, body, body.to, judge, ops, trash);
}

/** `{root: string | null, roots: string[], merge?: boolean}`. */
function archiveAsk(value) {
  return value !== null && typeof value === "object" && (value.root === null || text(value.root)) &&
    Array.isArray(value.roots) && value.roots.length <= 16 && value.roots.every(text) &&
    optional(value.merge, (merge) => typeof merge === "boolean");
}

/** How many numbered names an archive tries, as `firstFreePath` does. */
const ARCHIVE_NAMES = 100;

/** An archive of `body.from` (see the module note): the destination named here, then the move as any other. */
function archiveTo(ctx, body, judge, ops) {
  const source = ctx.lookupLive(body.from);
  // Asked first, so an absent note or one the caller cannot see is "not found" before anything about the archive.
  if (!source || !judge.sees({ path: body.from })) return answerOnly("NOT_FOUND");
  // The folder doing the Archive's job, as this reader sees it (the `jobs` ask's own answer, `facts.js`).
  if (judge.parsed === null) return answerOnly("NOT_READY");
  const folders = ctx.sql.exec("SELECT path, kind, role FROM ws_rows WHERE gone = 0 AND kind = 'folder'").toArray();
  const folderSees = (path) => folderVisibleAtScope(path, judge.clearance, judge.parsed.rules, judge.parsed.overrides);
  const job = folderJobsAnswer(folders.map((row) => ({ path: row.path, kind: row.kind, role: typeof row.role === "string" ? row.role : null })), folderSees).jobs.archive ?? null;
  const root = job ?? body.archive.root;
  if (root === null) return answerOnly("NO_ARCHIVE");
  if ([...(job === null ? [] : [job]), ...body.archive.roots].some((folder) => under(body.from, folder))) return answerOnly("ARCHIVED");
  const first = placeInArchive(ctx, judge, archiveDestination(root, body.from), source.kind);
  const merging = body.archive.merge === true && source.kind === "folder" && judge.sees({ path: first }) && ctx.lookupLive(first)?.kind === "folder";
  for (let n = 1; n <= ARCHIVE_NAMES; n += 1) {
    const to = numbered(first, n);
    if (!judge.sees({ path: to })) return answerOnly("HIDDEN_DESTINATION");
    if (merging) {
      // The whole folder judged first as one move to a free name, so a folder doing a job, or holding something hidden
      // or not the object's to move, is answered as it would be with nothing in its place.
      const checked = ops.move({ from: body.from, to, now: ctx.now, judge: (path) => judge.sees({ path }), check: true });
      if (checked.reason === "taken") continue;
      if (!checked.ok) return refused(checked);
      const own = ownFolderRefusal(body.from, source.kind, ops.jobs());
      if (own !== null) return answerOnly(own.code, own.said);
      // Merged only where the caller sees everything inside both, since a folder is then moved by name and a note's
      // name met: one with a folder or a note held back from them goes whole and numbered, as it would with nothing in its place, and nothing says why.
      const inside = [...checked.rows, ...liveUnder(ctx.sql, first)];
      const open = inside.every((row) => judge.sees({ path: row.path }));
      const size = open ? mergeSize(ctx, ops, body.from, first) : 0;
      if (size > 0 && size <= MERGE_MOVES) return mergeTo(ctx, ops, body, first);
    }
    const result = moveTo(ctx, body, to, judge, ops, false, { from: body.from, to });
    if (!NAME_HELD.has(result.answer.code)) return result;
  }
  return answerOnly("TAKEN");
}

/** A name something there holds, or holds but for case: an archive tries the next numbered one. */
const NAME_HELD = new Set(["TAKEN", "TWIN"]);

/** `path` with each folder on its way that is already there under another case called what it is called there. */
function placeInArchive(ctx, judge, path, kind) {
  let place = path;
  for (let depth = path.split("/").length; depth > 0; depth -= 1) {
    const twin = nameTwin(ctx.sql, judge, { to: place, kind, jobs: {} });
    if (twin === null || twin.last) return place;
    place = twin.instead;
  }
  return place;
}

/** The `n`th name an archive tries for `path`: the name itself, then `launch (2)`. */
const numbered = (path, n) => (n === 1 ? path : `${parentOf(path)}/${numberedName(path.slice(path.lastIndexOf("/") + 1), n)}`);

/** Every row at `folder` or under it. */
function liveUnder(sql, folder) {
  return sql.exec("SELECT path FROM ws_rows WHERE gone = 0 AND (path = ? OR (path >= ? || '/' AND path < ? || '0'))", folder, folder, folder).toArray();
}

/** The most moves one merge makes: one transaction holds the object's one thread for all of them. A bigger folder goes whole, numbered. */
export const MERGE_MOVES = 100;

/** How many moves merging `from` into `dest` makes. */
function mergeSize(ctx, ops, from, dest) {
  return ops.children(from).reduce((sum, child) => {
    const to = `${dest}/${child.path.slice(from.length + 1)}`;
    const inside = child.kind === "folder" && ctx.lookupLive(to)?.kind === "folder" ? mergeSize(ctx, ops, child.path, to) : 0;
    return sum + (inside || 1);
  }, 0);
}

/**
 * The contents of `body.from` moved into the folder already at `dest`, in this transaction, all or nothing: a folder
 * both hold is merged the same way, and a taken name arrives numbered. The emptied folder goes as any emptied one does.
 * Each is the move this op makes on its own, judged afresh, and the first refused rolls every earlier one back.
 */
function mergeTo(ctx, ops, body, dest) {
  const { archive: _archive, expectedEtag: _expectedEtag, ...caller } = body;
  const moves = [];
  const files = [];
  const changes = [];
  let rules = false;
  const place = (row, to) => {
    if (row.kind === "folder" && ctx.lookupLive(to)?.kind === "folder") {
      const inside = ops.children(row.path);
      for (const child of inside) place(child, `${to}/${child.path.slice(row.path.length + 1)}`);
      if (inside.length > 0) return;
    }
    let result = { answer: { ok: false, code: "TAKEN" } };
    for (let n = 1; n <= ARCHIVE_NAMES && NAME_HELD.has(result.answer.code); n += 1) {
      result = move(ctx, { ...caller, from: row.path, to: numbered(to, n) });
    }
    // Everything here was seen where it was, so what cannot be found is the place it goes to.
    if (result.answer.code === "NOT_FOUND") throw new WriteBatchStopped({ ok: false, code: "HIDDEN_DESTINATION" });
    if (result.answer.ok !== true) throw new WriteBatchStopped(result.answer);
    moves.push({ from: row.path, to: result.answer.to, kind: row.kind === "folder" ? "folder" : "note" });
    files.push(...result.answer.files);
    changes.push(...result.changes);
    rules = rules || result.rules === true;
  };
  for (const child of ops.children(body.from)) place(child, `${dest}/${child.path.slice(body.from.length + 1)}`);
  // One archive to whoever asked, so one audit line: the first change's, naming the folder.
  const audit = auditOf(body, "move", files.length);
  const told = changes.filter((change) => change.op === "tree");
  for (const change of told) delete change.record.audit;
  if (audit !== null) told[0].record.audit = { ...audit, archived: { from: body.from, to: dest } };
  return {
    answer: { ok: true, from: body.from, to: dest, count: files.length, at: ctx.now, files, moves },
    changes,
    narrows: WAIT_FOR_MIRROR,
    ...(rules ? { rules: true } : {}),
  };
}

/**
 * The move of `body.from` to `to`, checked, then made with its narrowing in this transaction. `archived` (`{from, to}`)
 * says it is an archive, so the audit line says so too (`objectRowsMirror.ts`).
 */
function moveTo(ctx, body, to, judge, ops, trash, archived) {
  // A caller moves what it sees, to a name it sees: a note may not be set where its mover could not find it again.
  if (!trash && !judge.sees({ path: to })) return answerOnly("NOT_FOUND");

  const asked = {
    from: body.from,
    to,
    now: ctx.now,
    trash,
    expectedEtag: body.expectedEtag,
    judge: (path) => judge.sees({ path }),
  };
  const checked = ops.move({ ...asked, check: true });
  if (!checked.ok) return refused(checked);
  let twins = [];
  if (!trash) {
    const jobs = ops.jobs();
    const refusal = ownFolderRefusal(body.from, checked.kind, jobs) ?? twinRefusal(ctx.sql, judge, { from: body.from, to, kind: checked.kind, jobs });
    if (refusal !== null) return answerOnly(refusal.code, refusal.said);
    // Read before the rows move, while the built-in folders are still at their old names.
    if (checked.kind === "folder") twins = twinsToFollow(ctx, jobs, body.from, to);
  }

  // The narrowing is written before the rows move (it reads the row at `from`), and goes to the mirror first.
  let narrowing = null;
  if (!trash) {
    // The role and names are the ones the judge read here, as for every other rule about this move.
    const narrowed = narrowForMoves(ctx, [{ from: body.from, to }], { owner: judge.clearance?.scope === "private", names: judge.clearance?.names ?? new Set() });
    if (!narrowed.ready) return answerOnly("NOT_READY");
    // Asked after the check above, so a name the caller cannot see is still "not found", never this.
    if (narrowed.refused) return answerOnly(narrowed.refused);
    narrowing = narrowed.change;
  }
  const result = ops.move(asked);
  // Every refusal was decided by the check above in this same transaction, so this cannot refuse; if it ever does,
  // throwing rolls the narrowing back with it.
  if (!result.ok) throw new WriteOpRefused(`the move refused after its check: ${result.reason}`);
  // The rules this object judges by name notes by path, and were kept before the rows moved: rendered again now, so
  // a moved note's own rule (a private base, a grant, the pin just written) is judged at its new name at once, and
  // never falls to the folder it landed in until the control plane's next push (2026-11-28: an archived private note
  // read as team). A trash keeps its rules at its old name for Restore.
  const rerendered = !trash && judgingSet(ctx) !== null;
  if (rerendered) keepRules(ctx, ctx.access.set().version);
  if (!trash && result.logSeq > 0) updateMoveVis(ctx.sql, result.logSeq);
  const { moved, folders, removed, count, etag } = result;
  if (!trash) ops.markTwins(to, ctx.now);
  const followed = followTwins(ctx, ops, twins);
  // The twins went as the Archive keeping step: whoever asked is told only of the notes among them they may see.
  const sees = followed.files.length === 0 ? null : judgeOf(ctx, body);
  const files = [...result.files, ...followed.files.filter((file) => sees.sees({ path: file.to }))];
  const audit = auditOf(body, "move", count);
  const change = treeChange(moved, folders, removed, audit === null || archived === undefined ? audit : { ...audit, archived }, trash);
  return {
    // `files`: every file moved, from and to, for a caller that follows them (the search projection, old copies).
    // `twins`: the moves the Archive made with it, for the records beside the rows and never for the caller to read.
    answer: { ok: true, from: body.from, to, count, at: moved.at, files, ...(followed.moves.length === 0 ? {} : { twins: followed.moves }), ...(etag === undefined ? {} : { etag }) },
    changes: [...(narrowing === null ? [] : [narrowing]), change, ...followed.changes],
    narrows: WAIT_FOR_MIRROR,
    ...(narrowing === null && !rerendered ? {} : { rules: true }),
  };
}

/** The move op by name, merged into `WRITE_OPS` (`writeOps.js`). */
export const MOVE_WRITE_OPS = Object.freeze({ "ws.write.move": move });
