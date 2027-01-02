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
 * With `wholeFolder` a folder move or archive carries the hidden rows under it too, with
 * their access records; the answer counts and names only what the caller may see, and a hidden row already holding a
 * destination name takes a number so the visible one lands where it would with nothing hidden there. A hidden
 * arrival takes a numbered name clear of every live row and every case fold (so a hidden private note never narrows
 * a visible note beside it), and a hidden destination folder holding visible content is split: its hidden rows move
 * aside and its visible children keep their path. A visible arrival numbers past a case-folded destination row as
 * main's archive merge does.
 *
 * Like an access write, a move does not wait for the mirror (`WAIT_FOR_MIRROR`, the owner's 0.1 s call): readers still
 * on Convex's rows may show the old place for the mirror's round trip.
 */

import { judgingSet, keepRules, WAIT_FOR_MIRROR } from "./accessWrite.js";
import { narrowForMoves, pinCarriedAccess, pinFoldCoveredBy } from "./accessMove.js";
import { sayingWhoSees } from "./moveToTeam.js";
import { auditOf, judgeOf, refused, treeChange } from "./treeWrites.js";
import { OLD_COPIES_ROOT, treeOps } from "./treeOps.js";
import { moveLogKept, stateOf, updateMoveVis } from "./moveLog.js";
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
 * `ws.write.move`: `{from, to | archive, expectedEtag?, trash?, wholeFolder?, scope, groups?, userId?, sealsChatHomes?}`.
 * Also each item of `ws.write.moveMany` (`moveManyWrites.js`), in that op's one transaction.
 */
export function move(ctx, body) {
  const archiving = body.archive !== undefined;
  if (!text(body.from) || (archiving ? body.to !== undefined : !text(body.to))) throw new WriteOpRefused("a move names where from and where to");
  if (archiving && !archiveAsk(body.archive)) throw new WriteOpRefused("an archive names its root and roots");
  if (!optional(body.expectedEtag, text)) throw new WriteOpRefused("an expected etag is text");
  if (!optional(body.trash, (value) => typeof value === "boolean")) throw new WriteOpRefused("trash is a boolean");
  if (!optional(body.wholeFolder, (value) => typeof value === "boolean")) throw new WriteOpRefused("wholeFolder is a boolean");
  if (archiving && body.trash === true) throw new WriteOpRefused("an archive is not a hidden move");
  if (!optional(body.sealsChatHomes, (value) => typeof value === "boolean")) throw new WriteOpRefused("sealsChatHomes is a boolean");
  if (!optional(body.groups, groupList)) throw new WriteOpRefused("groups are a list of names");
  if (!optional(body.userId, (value) => value === null || text(value))) throw new WriteOpRefused("a user id is text");
  const trash = body.trash === true;
  // The only hidden place a move may name is the old copies; the trash has its own op.
  if (trash && !body.to.startsWith(`${OLD_COPIES_ROOT}/`)) throw new WriteOpRefused("a hidden move goes among the old copies");
  const judge = judgeOf(ctx, body);
  // Only a split hidden destination's aside folder is kept live when its visible children are restored out: a
  // tombstone would leave its stored access path at the original name and hide what later stands there.
  const keepPaths = new Set();
  const ops = treeOps(ctx.sql, { keepsFolder: (row) => row.path !== undefined && keepPaths.has(row.path) });
  return archiving ? archiveTo(ctx, body, judge, ops, keepPaths) : moveTo(ctx, body, body.to, judge, ops, trash);
}

/** `{root: string | null, roots: string[], merge?: boolean}`. */
function archiveAsk(value) {
  return value !== null && typeof value === "object" && (value.root === null || text(value.root)) &&
    Array.isArray(value.roots) && value.roots.length <= 16 && value.roots.every(text) &&
    optional(value.merge, (merge) => typeof merge === "boolean");
}

/** How many numbered names an archive tries, as `firstFreePath` does. */
const ARCHIVE_NAMES = 100;

/** A name something there holds, or holds but for case: an archive tries the next numbered one. */
const NAME_HELD = new Set(["TAKEN", "TWIN"]);

/** An archive of `body.from` (see the module note): the destination named here, then the move as any other. */
function archiveTo(ctx, body, judge, ops, keepPaths) {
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
  let current = judge;
  const sees = (path) => current.sees({ path });
  const refresh = () => {
    if (judgingSet(ctx) !== null) current = judgeOf(ctx, body);
  };
  const displaced = [];
  const carriedMoves = [];
  let displacedRules = false;
  /** A refusal after any hidden displacement must roll that displacement back with the transaction. */
  const abortWith = (result) => {
    if (displaced.length > 0 || displacedRules) throw new WriteBatchStopped(result.answer ?? result);
    return result;
  };
  // With whole-folder moves a hidden row already holding the destination's root name takes a number, so the visible
  // one lands where it would with nothing there.
  if (body.wholeFolder === true) {
    // A hidden case-folded twin at the name (`a.md` beside hidden `A.md`) folds its override onto the visible
    // destination: move it aside too, before the visible arrival is judged.
    const foldedHidden = caseTwinRows(ctx.sql, first).filter(
      (twin) => !sees(twin.path) && !(twin.kind === "folder" && hasVisibleInside(ctx.sql, twin.path, sees)),
    );
    const foldedAsides = [];
    const avoidFolded = new Set();
    for (const twin of foldedHidden) {
      const aside = firstFreeArchiveName(ctx, twin.path, avoidFolded);
      if (aside === null) return abortWith(answerOnly("TAKEN"));
      avoidFolded.add(foldPath(aside));
      foldedAsides.push({ twin, aside });
    }
    for (const { twin, aside } of foldedAsides) {
      const carried = carryChild(ctx, body, twin.path, aside, ops);
      if (carried.answer?.ok !== true) return abortWith(carried);
      displaced.push(...(carried.changes ?? (carried.change ? [carried.change] : [])));
      carriedMoves.push({ from: twin.path, to: aside, kind: twin.kind === "folder" ? "folder" : "note" });
      displacedRules = displacedRules || carried.rules === true;
      refresh();
    }
  }
  if (body.wholeFolder === true && ctx.lookupLive(first) !== null && !sees(first)) {
    const held = ctx.lookupLive(first);
    const hiddenKind = held?.kind === "folder" ? "folder" : "note";
    // A hidden folder holding visible content keeps that content at its path: its hidden rows move aside and its
    // visible children return. Distinguishing it by the caller's own sight keeps hidden items from changing the answer.
    const layout = held?.kind === "folder" ? visibleLayout(ctx.sql, first, sees) : [];
    const splits = layoutHasVisible(layout);
    // When the source will take a numbered name (a note, or a folder the caller sees as empty), the hidden aside
    // must not consume the number the visible arrival takes as it would with nothing hidden there.
    const willMerge = body.archive.merge === true && source.kind === "folder" && hasVisibleInside(ctx.sql, body.from, sees);
    const visibleTarget = splits && !willMerge ? firstFreeVisibleNumbered(ctx.sql, first, sees) : null;
    const aside = firstFreeArchiveName(ctx, first, visibleTarget === null ? null : new Set([foldPath(visibleTarget)]));
    if (aside === null) return abortWith(answerOnly("TAKEN"));
    const carried = carryChild(ctx, body, first, aside, ops);
    if (carried.answer?.ok !== true) return abortWith(carried);
    if (splits) keepPaths.add(aside);
    displaced.push(...(carried.changes ?? (carried.change ? [carried.change] : [])));
    carriedMoves.push({ from: first, to: aside, kind: hiddenKind });
    displacedRules = displacedRules || carried.rules === true;
    refresh();
    if (splits) {
      const env = { changes: displaced, refresh, rules: displacedRules, carriedMoves };
      restoreVisibleLayout(ctx, body, layout, first, aside, ops, env, keepPaths);
      displacedRules = env.rules;
      refresh();
    }
  }
  const finish = (result) => {
    if (result.answer?.ok !== true) {
      // A refusal after the hidden row was moved aside takes it back with the transaction.
      if (displaced.length > 0 || displacedRules) throw new WriteBatchStopped(result.answer);
      return result;
    }
    const nested = Array.isArray(result.answer.carriedMoves) ? result.answer.carriedMoves : [];
    const allCarried = carriedMoves.length === 0 ? nested : [...carriedMoves, ...nested];
    if (displaced.length === 0 && !displacedRules) {
      return allCarried.length === 0 ? result : { ...result, answer: { ...result.answer, carriedMoves: allCarried } };
    }
    const rest = result.changes ?? (result.change ? [result.change] : []);
    return {
      ...result,
      changes: [...displaced, ...rest],
      answer: { ...result.answer, ...(allCarried.length > 0 ? { carriedMoves: allCarried } : {}) },
      ...(displacedRules || result.rules === true ? { rules: true } : {}),
    };
  };
  const merging = body.archive.merge === true && source.kind === "folder" && sees(first) && ctx.lookupLive(first)?.kind === "folder";
  const sourceShown = sees(body.from) || (source.kind === "folder" && hasVisibleInside(ctx.sql, body.from, sees));
  // A visible folder with visible content merges into the visible folder at the destination; the numbered loop
  // below only finds a free name to judge the source move, so it must not displace hidden rows at those names.
  const mergesIntoBase = merging && hasVisibleInside(ctx.sql, body.from, sees);
  for (let n = 1; n <= ARCHIVE_NAMES; n += 1) {
    const to = numbered(first, n);
    if (body.wholeFolder === true && n > 1 && sourceShown) {
      // A visible arrival at a numbered name numbers past a visible row, or a hidden case-folded folder holding
      // visible content (which occupies the name visibly), as `visibleNumberedTarget` does in the control plane.
      const exactHere = ctx.lookupLive(to);
      if (exactHere !== null && (sees(to) || (exactHere.kind === "folder" && hasVisibleInside(ctx.sql, to, sees)))) continue;
      const visibleTwin = caseTwinRows(ctx.sql, to).some(
        (twin) => sees(twin.path) || (twin.kind === "folder" && hasVisibleInside(ctx.sql, twin.path, sees)),
      );
      if (visibleTwin) continue;
    }
    if (!mergesIntoBase && body.wholeFolder === true && (sourceShown || !sees(to))) {
      // A hidden row occupying this clean numbered target (exactly or by case fold) moves aside so the visible
      // arrival takes it as it would with nothing hidden there.
      const hiddenHere = [];
      const exact = ctx.lookupLive(to);
      if (exact !== null && !sees(to) && !(exact.kind === "folder" && hasVisibleInside(ctx.sql, to, sees))) {
        hiddenHere.push({ path: to, kind: exact.kind });
      }
      for (const twin of caseTwinRows(ctx.sql, to)) {
        if (sees(twin.path)) continue;
        if (twin.kind === "folder" && hasVisibleInside(ctx.sql, twin.path, sees)) continue;
        hiddenHere.push(twin);
      }
      const avoid = new Set([foldPath(to)]);
      for (const hidden of hiddenHere) {
        const aside = firstFreeArchiveName(ctx, hidden.path, avoid);
        if (aside === null) return finish(answerOnly("TAKEN"));
        const carried = carryChild(ctx, body, hidden.path, aside, ops);
        if (carried.answer?.ok !== true) return finish(carried);
        displaced.push(...(carried.changes ?? (carried.change ? [carried.change] : [])));
        carriedMoves.push({ from: hidden.path, to: aside, kind: hidden.kind === "folder" ? "folder" : "note" });
        displacedRules = displacedRules || carried.rules === true;
        refresh();
      }
    }
    // A refusal after a hidden row was displaced above must roll that displacement back with the transaction.
    if (!sees(to)) {
      // Merging into the visible folder at the base does not land at a numbered name: a hidden occupant there is
      // simply not a free name to judge the source move by.
      if (mergesIntoBase) continue;
      return finish(answerOnly("HIDDEN_DESTINATION"));
    }
    if (merging) {
      // The whole folder judged first as one move to a free name, so a folder doing a job, or holding something hidden
      // or not the object's to move, is answered as it would be with nothing in its place.
      const checked = ops.move({ from: body.from, to, now: ctx.now, judge: (path) => sees(path), check: true, includeHidden: body.wholeFolder === true });
      if (checked.reason === "taken") continue;
      if (!checked.ok) return finish(refused(checked));
      const own = ownFolderRefusal(body.from, source.kind, ops.jobs());
      if (own !== null) return finish(answerOnly(own.code, own.said));
      // Merged only where the caller sees everything inside both, since a folder is then moved by name and a note's
      // name met: one with a folder or a note held back from them goes whole and numbered, as it would with nothing in its place, and nothing says why.
      // With whole-folder moves the merge always runs, hidden items included, and the answer reads like a clean one.
      // A folder the caller sees as empty (even one holding only hidden rows) takes a numbered name instead, as an
      // empty one does, so a hidden child never changes what happens to the folder.
      const inside = [...checked.rows, ...liveUnder(ctx.sql, first)];
      const open = body.wholeFolder === true || inside.every((row) => sees(row.path));
      const size = open ? mergeSize(ctx, ops, body.from, first) : 0;
      // A folder with a visible note anywhere beneath it merges as a visible one would, even when the folder
      // itself is hidden from the caller; one the caller sees as empty (hidden rows or not) goes whole and numbered.
      if (open && size > 0 && size <= MERGE_MOVES && hasVisibleInside(ctx.sql, body.from, sees)) return finish(mergeTo(ctx, body, first, current, ops, keepPaths));
    }
    const result = moveTo(ctx, body, to, current, ops, false, { from: body.from, to });
    if (!NAME_HELD.has(result.answer.code)) return finish(result);
  }
  return finish(answerOnly("TAKEN"));
}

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

/** The first free numbered name after `path` in Archive, as a hidden row is moved aside. */
function firstFreeArchiveName(ctx, path, avoidFolded = null) {
  for (let n = 2; n <= ARCHIVE_NAMES; n += 1) {
    const candidate = numbered(path, n);
    if (avoidFolded !== null && avoidFolded.has(foldPath(candidate))) continue;
    if (liveUnder(ctx.sql, candidate).length > 0 || caseTwinRows(ctx.sql, candidate).length > 0) continue;
    return candidate;
  }
  return null;
}

/** The `n`th name an archive tries for `path`: the name itself, then `launch (2)`. */
const numbered = (path, n) => (n === 1 ? path : `${parentOf(path)}/${numberedName(path.slice(path.lastIndexOf("/") + 1), n)}`);

/** Every row at `folder` or under it. */
function liveUnder(sql, folder) {
  return sql.exec("SELECT path FROM ws_rows WHERE gone = 0 AND (path = ? OR (path >= ? || '/' AND path < ? || '0'))", folder, folder, folder).toArray();
}

/** The rows directly in `folder`, by name. */
function childrenOf(sql, folder) {
  return sql.exec(
    "SELECT path, kind FROM ws_rows WHERE gone = 0 AND path >= ? || '/' AND path < ? || '0' AND instr(substr(path, length(?) + 2), '/') = 0 ORDER BY path",
    folder, folder, folder,
  ).toArray();
}

/** Whether a caller who sees `folder` or not still sees a note or folder anywhere beneath it. */
function hasVisibleInside(sql, folder, sees) {
  return liveUnder(sql, folder).some((row) => row.path !== folder && sees(row.path));
}

const foldPath = (path) => path.normalize("NFC").toLowerCase();

/** Live rows directly beside `path` that fold to its name (differing only by case). */
function caseTwinRows(sql, path) {
  const slash = path.lastIndexOf("/");
  const parent = slash < 0 ? "" : path.slice(0, slash);
  const folded = foldPath(path);
  return childrenOf(sql, parent)
    .filter((row) => row.path !== path && foldPath(row.path) === folded)
    .map((row) => ({ path: row.path, kind: row.kind }));
}

/** The first numbered name a visible arrival takes against visible rows only, ignoring hidden occupancy. */
function firstFreeVisibleNumbered(sql, path, sees) {
  for (let n = 2; n <= ARCHIVE_NAMES; n += 1) {
    const candidate = numbered(path, n);
    if (liveUnder(sql, candidate).some((row) => sees(row.path))) continue;
    const visibleTwin = caseTwinRows(sql, candidate).some(
      (twin) => sees(twin.path) || (twin.kind === "folder" && hasVisibleInside(sql, twin.path, sees)),
    );
    if (visibleTwin) continue;
    return candidate;
  }
  return null;
}

/** The children of `folder` with each one's visibility to the caller now, recursively, before a displacement. */
function visibleLayout(sql, folder, sees) {
  return childrenOf(sql, folder).map((child) => ({
    name: child.path.slice(folder.length + 1),
    kind: child.kind,
    visible: sees(child.path),
    children: child.kind === "folder" ? visibleLayout(sql, child.path, sees) : [],
  }));
}

function layoutHasVisible(nodes) {
  return nodes.some((node) => node.visible || (node.kind === "folder" && layoutHasVisible(node.children)));
}

/**
 * A hidden destination folder holding visible content is split rather than displaced whole: its hidden rows stay
 * aside, while every visible child (and every visible descendant of a hidden folder inside it) returns to its own
 * path, silently and with its access record. No visible content moves on account of a hidden row.
 */
function restoreVisibleLayout(ctx, body, nodes, origFolder, asideFolder, ops, env, keepPaths) {
  for (const node of nodes) {
    if (!node.visible && !(node.kind === "folder" && layoutHasVisible(node.children))) continue;
    if (node.visible) {
      const from = `${asideFolder}/${node.name}`;
      const to = `${origFolder}/${node.name}`;
      const restored = carryChild(ctx, body, from, to, ops);
      if (restored.answer?.ok !== true) throw new WriteBatchStopped(restored.answer);
      env.changes.push(...(restored.changes ?? (restored.change ? [restored.change] : [])));
      env.carriedMoves.push({ from, to, kind: node.kind === "folder" ? "folder" : "note" });
      env.rules = env.rules || restored.rules === true;
      env.refresh();
    } else {
      // A hidden folder restored out of keeps its row live at its aside name, so its own access record never falls
      // back to the restored path and hides the visible content there.
      const nestedAside = `${asideFolder}/${node.name}`;
      keepPaths.add(nestedAside);
      restoreVisibleLayout(ctx, body, node.children, `${origFolder}/${node.name}`, nestedAside, ops, env, keepPaths);
    }
  }
}

/** The most moves one merge makes: one transaction holds the object's one thread for all of them. */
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
 * Moves a row the caller cannot see as part of a merge into Archive: the rows travel
 * with their access records by token, nothing is narrowed and the caller's answer never names this row.
 */
function carryChild(ctx, body, from, to, ops) {
  // A hidden carry must keep the rules rendered after it; without a settled access set it cannot, so it refuses
  // before writing anything rather than moving a row under stale rules.
  if (judgingSet(ctx) === null) return answerOnly("NOT_READY");
  const asked = { from, to, now: ctx.now, trash: false, includeHidden: true };
  const checked = ops.move({ ...asked, check: true });
  if (!checked.ok) return refused(checked);
  // A hidden row that inherited its setting from an ancestor left behind keeps its own copy on its record, so the
  // move into a visible folder never widens it. Every live twin its narrowing override folds onto is pinned first
  // too, so moving the override away never widens that twin to team.
  const beforePins = ctx.access.memberRules(ctx.now);
  const covered = pinFoldCoveredBy(ctx, from, to);
  if (!covered.ready) return answerOnly("NOT_READY");
  const pinned = pinCarriedAccess(ctx, [{ from, to }], { member: beforePins });
  if (!pinned.ready) return answerOnly("NOT_READY");
  const result = ops.move(asked);
  if (!result.ok) throw new WriteOpRefused(`the carry refused after its check: ${result.reason}`);
  keepRules(ctx, ctx.access.set().version);
  if (result.logSeq > 0) updateMoveVis(ctx.sql, result.logSeq);
  const change = treeChange(result.moved, result.folders, result.removed, null, false);
  const pinChanges = [covered.change, pinned.change].filter((entry) => entry !== null);
  return {
    answer: { ok: true, from, to, count: result.count, at: result.moved.at, files: result.files },
    changes: [...pinChanges, change],
    narrows: WAIT_FOR_MIRROR,
    rules: true,
  };
}

/**
 * The contents of `body.from` moved into the folder already at `dest`, in this transaction, all or nothing: a folder
 * both hold is merged the same way, and a taken name arrives numbered. The emptied folder goes as any emptied one does.
 * Each is the move this op makes on its own, judged afresh, and the first refused rolls every earlier one back.
 * With `wholeFolder`, hidden items go too; a hidden row already holding a name takes a number so the visible one lands
 * where it would with nothing there, and its old link forwards (the mirror records the move of the hidden row).
 */
function mergeTo(ctx, body, dest, judge, ops, keepPaths) {
  const { archive: _archive, expectedEtag: _expectedEtag, ...caller } = body;
  const whole = body.wholeFolder === true;
  const logFrom = moveLogKept(ctx.sql) ? stateOf(ctx.sql, "seq") + 1 : 0;
  const moves = [];
  const carriedMoves = [];
  const files = [];
  const changes = [];
  let rules = false;
  let current = judge;
  const refresh = () => {
    if (judgingSet(ctx) !== null) current = judgeOf(ctx, body);
  };
  const visible = (path) => current.sees({ path });
  /** Whether no live row is at `path` or under it. */
  const freeAt = (path) => liveUnder(ctx.sql, path).length === 0;
  // Every caller-visible arrival this merge is about to place reserves its folded target before any hidden twin
  // is displaced, so a hidden row never takes a name a visible child will use at any depth.
  const plannedVisibleFolds = new Set();
  const underSource = ctx.sql.exec(
    "SELECT path, kind FROM ws_rows WHERE gone = 0 AND path >= ? || '/' AND path < ? || '0' ORDER BY path",
    body.from, body.from,
  ).toArray();
  const visiblePaths = new Set();
  const visibleFolders = new Set();
  for (const row of underSource) {
    if (!visible(row.path)) continue;
    visiblePaths.add(row.path);
    for (let parent = parentOf(row.path); parent.length > body.from.length; parent = parentOf(parent)) visibleFolders.add(parent);
  }
  for (const row of underSource) {
    if (visiblePaths.has(row.path) || (row.kind === "folder" && visibleFolders.has(row.path))) {
      plannedVisibleFolds.add(foldPath(`${dest}${row.path.slice(body.from.length)}`));
    }
  }
  /** The first free numbered name after `path`, or null: no live row there (nor under it), and no row folds to it. */
  const firstFreeNumbered = (path, avoidFolded = null) => {
    for (let n = 2; n <= ARCHIVE_NAMES; n += 1) {
      const candidate = numbered(path, n);
      const folded = foldPath(candidate);
      if (plannedVisibleFolds.has(folded)) continue;
      if (avoidFolded !== null && avoidFolded.has(folded)) continue;
      if (freeAt(candidate) && caseTwinRows(ctx.sql, candidate).length === 0) return candidate;
    }
    return null;
  };
  /** Whether a hidden arrival may take `candidate`: free there and under it, and folding onto no live row or
   * visible target (a hidden private note beside a visible case twin would narrow that visible note). */
  const hiddenFreeAt = (candidate) =>
    freeAt(candidate) && caseTwinRows(ctx.sql, candidate).length === 0 && !plannedVisibleFolds.has(foldPath(candidate));
  // A hidden row already at a name the visible one takes moves aside first, to the first free numbered name.
  const displaceHidden = (target, avoidFolded = null) => {
    if (moves.length + carriedMoves.length >= MERGE_MOVES) throw new WriteBatchStopped({ ok: false, code: "NOT_READY" });
    const aside = firstFreeNumbered(target, avoidFolded);
    if (aside === null) throw new WriteBatchStopped({ ok: false, code: "TAKEN" });
    const asideResult = carryChild(ctx, body, target, aside, ops);
    if (asideResult.answer.ok !== true) throw new WriteBatchStopped(asideResult.answer);
    const kind = ctx.lookupLive(aside)?.kind === "folder" ? "folder" : "note";
    carriedMoves.push({ from: target, to: aside, kind });
    changes.push(...asideResult.changes);
    rules = rules || asideResult.rules === true;
    refresh();
  };
  const place = (row, to) => {
    if (moves.length + carriedMoves.length >= MERGE_MOVES) throw new WriteBatchStopped({ ok: false, code: "NOT_READY" });
    const rowVisible = visible(row.path);
    // A hidden folder may hold notes the caller sees; those notes land where a visible folder's would.
    const rowHasVisible = row.kind === "folder" && hasVisibleInside(ctx.sql, row.path, visible);
    const rowShown = rowVisible || rowHasVisible;
    let destLive = ctx.lookupLive(to);
    if (whole && rowShown) {
      // Hidden case-folded twins at this destination move aside before the caller-visible arrival lands plain.
      const foldedHidden = caseTwinRows(ctx.sql, to).filter(
        (twin) => !visible(twin.path) && !(twin.kind === "folder" && hasVisibleInside(ctx.sql, twin.path, visible)),
      );
      for (const twin of foldedHidden) displaceHidden(twin.path);
      if (foldedHidden.length > 0) destLive = ctx.lookupLive(to);
    }
    if (whole && destLive !== null && rowShown && !visible(to)) {
      // A hidden destination folder holding visible content is split: hidden rows aside, visible content kept at its
      // path, and the source merges into the visible folder that remains as it would with nothing hidden there.
      if (destLive.kind === "folder" && hasVisibleInside(ctx.sql, to, visible)) {
        if (moves.length + carriedMoves.length >= MERGE_MOVES) throw new WriteBatchStopped({ ok: false, code: "NOT_READY" });
        const layout = visibleLayout(ctx.sql, to, visible);
        const willMerge = row.kind === "folder" && rowHasVisible;
        const visibleTarget = willMerge ? null : firstFreeVisibleNumbered(ctx.sql, to, visible);
        if (!willMerge && visibleTarget === null) throw new WriteBatchStopped({ ok: false, code: "TAKEN" });
        const aside = firstFreeNumbered(to, visibleTarget === null ? null : new Set([foldPath(visibleTarget)]));
        if (aside === null) throw new WriteBatchStopped({ ok: false, code: "TAKEN" });
        const asideResult = carryChild(ctx, body, to, aside, ops);
        if (asideResult.answer.ok !== true) throw new WriteBatchStopped(asideResult.answer);
        keepPaths.add(aside);
        carriedMoves.push({ from: to, to: aside, kind: "folder" });
        changes.push(...asideResult.changes);
        rules = rules || asideResult.rules === true;
        refresh();
        const env = { changes, refresh, rules, carriedMoves };
        restoreVisibleLayout(ctx, body, layout, to, aside, ops, env, keepPaths);
        rules = env.rules;
        refresh();
      } else {
        displaceHidden(to);
      }
    }
    const destNow = ctx.lookupLive(to);
    const inside = childrenOf(ctx.sql, row.path);
    // Only a folder with something the caller can see merges into the folder there; one that reads as empty (even
    // holding hidden rows) goes whole to a numbered name, as an empty folder does.
    if (row.kind === "folder" && rowHasVisible && destNow?.kind === "folder" && visible(to)) {
      for (const child of inside) place(child, `${to}/${child.path.slice(row.path.length + 1)}`);
      return;
    }
    let result = { answer: { ok: false, code: "TAKEN" } };
    for (let n = 1; n <= ARCHIVE_NAMES && NAME_HELD.has(result.answer.code); n += 1) {
      const candidate = numbered(to, n);
      if (rowShown && whole) {
        // A case-folded sibling the caller sees — a visible row, or a hidden folder holding visible content — holds
        // the name: a merge numbers past it at every name, as main's archive merge does for a visible sibling
        // (`moveTo` still refuses `TWIN` on a direct move). A hidden folder carrying visible descendants is judged
        // as a visible arrival too, including one standing exactly at a numbered target.
        const exactOccupant = ctx.lookupLive(candidate);
        if (
          exactOccupant !== null && !visible(candidate) &&
          exactOccupant.kind === "folder" && hasVisibleInside(ctx.sql, candidate, visible)
        ) continue;
        const twins = caseTwinRows(ctx.sql, candidate);
        const visibleTwin = twins.some(
          (twin) => visible(twin.path) || (twin.kind === "folder" && hasVisibleInside(ctx.sql, twin.path, visible)),
        );
        if (visibleTwin) continue;
        // Hidden rows standing at the clean numbered target move aside first, so visible content keeps its clean path.
        const hiddenHere = [];
        const exact = ctx.lookupLive(candidate);
        if (exact !== null && !visible(candidate) && !(exact.kind === "folder" && hasVisibleInside(ctx.sql, candidate, visible))) {
          hiddenHere.push({ path: candidate, kind: exact.kind });
        }
        for (const twin of caseTwinRows(ctx.sql, candidate)) {
          if (visible(twin.path)) continue;
          if (twin.kind === "folder" && hasVisibleInside(ctx.sql, twin.path, visible)) continue;
          hiddenHere.push(twin);
        }
        const avoid = new Set([foldPath(candidate)]);
        for (const hidden of hiddenHere) displaceHidden(hidden.path, avoid);
      }
      // A hidden arrival never lands on a name folding any live row (visible or hidden) or a visible child's
      // planned target: it takes the next numbered name clear of every fold, silently.
      if (whole && !rowShown && !hiddenFreeAt(candidate)) continue;
      result = rowVisible && (whole || visible(to))
        ? move(ctx, { ...caller, from: row.path, to: candidate, ...(whole ? { wholeFolder: true, leavesFolder: true } : {}) })
        : carryChild(ctx, body, row.path, candidate, ops);
    }
    // Everything here was seen where it was, so what cannot be found is the place it goes to.
    if (result.answer.code === "NOT_FOUND") throw new WriteBatchStopped({ ok: false, code: "HIDDEN_DESTINATION" });
    if (result.answer.ok !== true) throw new WriteBatchStopped(result.answer);
    (rowVisible ? moves : carriedMoves).push({ from: row.path, to: result.answer.to, kind: row.kind === "folder" ? "folder" : "note" });
    const shownFiles = rowVisible
      ? (result.answer.files ?? [])
      : (result.answer.files ?? []).filter((file) => visible(file.from));
    if (rowVisible) files.push(...shownFiles);
    else {
      // A visible note carried inside a hidden folder is still the caller's move: count it and let its links follow.
      files.push(...shownFiles);
      for (const file of shownFiles) moves.push({ from: file.from, to: file.to, kind: "note" });
    }
    changes.push(...(result.changes ?? (result.change ? [result.change] : [])));
    rules = rules || result.rules === true;
    refresh();
  };
  for (const child of childrenOf(ctx.sql, body.from)) place(child, `${dest}/${child.path.slice(body.from.length + 1)}`);
  if (rules && judgingSet(ctx) !== null) keepRules(ctx, ctx.access.set().version);
  if (logFrom > 0) updateMoveVis(ctx.sql, logFrom);
  // One archive to whoever asked, so one audit line: the first change's, naming the folder.
  const audit = auditOf(body, "move", files.length);
  const told = changes.filter((change) => change.op === "tree");
  for (const change of told) delete change.record.audit;
  if (audit !== null) told[0].record.audit = { ...audit, archived: { from: body.from, to: dest } };
  return {
    answer: { ok: true, from: body.from, to: dest, count: files.length, at: ctx.now, files, moves, ...(carriedMoves.length ? { carriedMoves } : {}) },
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
  const whole = body.wholeFolder === true;

  const asked = {
    from: body.from,
    to,
    now: ctx.now,
    trash,
    expectedEtag: body.expectedEtag,
    judge: (path) => judge.sees({ path }),
    includeHidden: whole,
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
  let covered = { ready: true, change: null };
  if (!trash && whole) {
    // A whole-folder move carries hidden rows; a narrowing note override it moves away must not leave a folded twin
    // behind that widens to team.
    // A merge moves what is inside and leaves the folder's own setting behind, so each row keeps what it had from it.
    covered = pinFoldCoveredBy(ctx, body.from, to, body.leavesFolder === true ? {} : { sees: (path) => judge.sees({ path }) });
    if (!covered.ready) {
      if (narrowing !== null) throw new WriteBatchStopped({ ok: false, code: "NOT_READY" });
      return answerOnly("NOT_READY");
    }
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
  const { moved, folders, removed, count, etag, files } = result;
  if (!trash) ops.markTwins(to, ctx.now);
  const followed = followTwins(ctx, ops, twins);
  // The twins went as the Archive keeping step: whoever asked is told only of the notes among them they may see.
  const sees = followed.files.length === 0 ? null : judgeOf(ctx, body);
  // With whole-folder moves the caller sees and counts only the rows it could see before the move, as if the hidden
  // ones were not there; the hidden rows themselves travel unchanged with their access records.
  const movedFiles = whole ? files.filter((file) => judge.sees({ path: file.from })) : files;
  const visibleCount = whole ? checked.rows.filter((row) => judge.sees({ path: row.path })).length : count;
  const answerFiles = [...movedFiles, ...followed.files.filter((file) => sees.sees({ path: file.to }))];
  const audit = auditOf(body, "move", visibleCount);
  const change = treeChange(moved, folders, removed, audit === null || archived === undefined ? audit : { ...audit, archived }, trash);
  return {
    // `files`: every file the caller may see moved, from and to, for a caller that follows them (the search projection, old copies).
    // `twins`: the moves the Archive made with it, for the records beside the rows and never for the caller to read.
    answer: { ok: true, from: body.from, to, count: visibleCount, at: moved.at, files: answerFiles, ...(followed.moves.length === 0 ? {} : { twins: followed.moves }), ...(etag === undefined ? {} : { etag }) },
    changes: [...(narrowing === null ? [] : [narrowing]), ...(covered.change === null ? [] : [covered.change]), change, ...followed.changes],
    narrows: WAIT_FOR_MIRROR,
    ...(narrowing === null && covered.change === null && !rerendered ? {} : { rules: true }),
  };
}

/** The move op by name, merged into `WRITE_OPS` (`writeOps.js`). */
export const MOVE_WRITE_OPS = Object.freeze({ "ws.write.move": sayingWhoSees(move) });
