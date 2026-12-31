/**
 * Archive keeps the workspace's shape (owner, 2026-10-18; `docs/decisions/app-and-console/folder-jobs.md`): each
 * built-in folder has a twin at `<archive>/<its path>`, and the twin follows the built-in folder's renames and moves,
 * here in the same transaction as the move itself (`moveWrites.js`).
 *
 * The twin's move is the Archive keeping step, not the caller's request, so it is made as an owner's: a member who
 * renames Projects moves Archive/Projects too, whether or not they can see everything in it, and is told only of what
 * they may see. Nobody was told whom it opens to, so whatever would open to somebody new is kept to the owners. A twin that cannot follow
 * stays where it is; nothing is lost.
 */

import { keepRules, judgingSet } from "./accessWrite.js";
import { narrowForMoves } from "./accessMove.js";
import { updateMoveVis } from "./moveLog.js";
import { treeChange } from "./treeWrites.js";
import { numberedName } from "../../../../packages/shared/src/archiveMirror.cjs";

const under = (path, folder) => path === folder || path.startsWith(`${folder}/`);
const nameOf = (path) => path.slice(path.lastIndexOf("/") + 1);
const parentOf = (path) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");

/** The most moves one twin takes to follow, and the names tried for a note whose name is taken there. */
const TWIN_MOVES = 100;
const NAMES = 100;

/**
 * The twins a move of `from` to `to` carries, outermost first: for each built-in folder at or under `from`, the live
 * folder at `<archive>/<old path>`. None for a move into, out of or inside the Archive. Read before the rows move.
 */
export function twinsToFollow(ctx, jobs, from, to) {
  const archive = jobs.archive ?? null;
  if (archive === null || under(from, archive) || under(to, archive)) return [];
  const homes = Object.entries(jobs)
    .filter(([job, home]) => job !== "archive" && typeof home === "string" && under(home, from))
    .map(([, home]) => home)
    .sort((a, b) => a.length - b.length);
  const follow = [];
  for (const home of homes) {
    const twin = `${archive}/${home}`;
    if (follow.some((outer) => under(twin, outer.from)) || ctx.lookupLive(twin)?.kind !== "folder") continue;
    follow.push({ from: twin, to: `${archive}/${to}${home.slice(from.length)}` });
  }
  return follow;
}

/** The single moves that take `from` to `to`, merging into a folder already there; null when they are too many. */
function plan(ctx, ops, from, to) {
  const moves = [];
  const place = (path, kind, dest) => {
    const there = ctx.lookupLive(dest);
    if (there === null || there === undefined) return moves.push({ from: path, to: dest });
    if (kind === "folder" && there.kind === "folder") {
      for (const child of ops.children(path)) place(child.path, child.kind, `${dest}/${nameOf(child.path)}`);
      return undefined;
    }
    for (let n = 2; n <= NAMES; n += 1) {
      const next = `${parentOf(dest)}/${numberedName(nameOf(dest), n)}`;
      if (!ctx.lookupLive(next)) return moves.push({ from: path, to: next });
    }
    return undefined;
  };
  place(from, "folder", to);
  return moves.length > TWIN_MOVES ? null : moves;
}

/** Makes the moves of `twins`. Answers the changes for the mirror, the moves made and every file moved, from and to. */
export function followTwins(ctx, ops, twins) {
  const changes = [];
  const files = [];
  const moves = [];
  for (const twin of twins) {
    for (const move of plan(ctx, ops, twin.from, twin.to) ?? []) {
      const asked = { ...move, now: ctx.now };
      if (!ops.move({ ...asked, check: true }).ok) continue;
      const narrowed = narrowForMoves(ctx, [move], { keepShut: true });
      if (!narrowed.ready || narrowed.refused) continue;
      if (narrowed.change !== null) changes.push(narrowed.change);
      const result = ops.move(asked);
      if (!result.ok) throw new Error(`a twin's move refused after its check: ${result.reason}`);
      if (judgingSet(ctx) !== null) keepRules(ctx, ctx.access.set().version);
      if (result.logSeq > 0) updateMoveVis(ctx.sql, result.logSeq);
      changes.push(treeChange(result.moved, result.folders, result.removed, null, false));
      files.push(...result.files);
      moves.push({ ...move, kind: result.moved.kind === "folder" ? "folder" : "note" });
    }
  }
  return { changes, files, moves };
}
