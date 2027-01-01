/**
 * A move's narrowing, decided in the workspace object (`apps/convex/functions/lib/nodes/setAccess.ts`
 * `narrowRowsForMoves`, the control plane's): a row moved from a narrower place into a folder open to the whole team
 * takes base `private` on its own row, before the move, so the move carries it. A row whose base is already that is left
 * alone, its list included, and nothing else is rewritten: a child that inherits follows its parent.
 *
 * `narrowForMoves(ctx, moves)` runs inside the caller's transaction (a tree op that moves rows calls it first) and
 * returns the mirror's change, or null when no move narrowed. `ws.write.narrowMoves` is the same as an op of its own.
 * Each move is judged by the rules the moves before it left, as the control plane judges a batch.
 *
 * What each move does is `moveOutcome` (`../privacy/landing.js`). One its mover may not make answers `refused`, the
 * code, with nothing written.
 *
 * `pinCarriedAccess(ctx, moves)` is the hidden carry's counterpart: a hidden row moved out from under a folder left
 * behind keeps its inherited setting as its own record, without a mover-permission check (the mover never chose it).
 */

import { effectiveVisibility, overrideFor, PrivacyOverrides, visibilityOf } from "../privacy/engine.js";
import { moveOutcome, opensToSomebodyNew } from "../privacy/landing.js";
import { judgingSet, keepRules, WAIT_FOR_MIRROR } from "./accessWrite.js";
import { WriteOpRefused } from "./writeRefusal.js";

const MAX_MOVES = 500;
const text = (value) => typeof value === "string" && value !== "" && value.length <= 1024 && !value.includes("\0");
const fold = (path) => path.normalize("NFC").toLowerCase();
/** What a record renders as to a member (`visibilityFor`). */
const memberVis = (record) =>
  record.base === "team" ? "team" : record.grantees.length > 0 ? `@#${record.token}` : "private";

/** The member rules as the privacy engine reads them. */
function judged(rules) {
  const overrides = new PrivacyOverrides();
  for (const note of rules.notes) overrides.set(note.path, note.visibility);
  return { folders: rules.folders.map((folder) => ({ prefix: folder.prefix, vis: folder.visibility })), overrides };
}

/**
 * Pin each moved row that would widen. `null` when none did (or there is no set to decide by: the caller then
 * refuses the move). Otherwise the change for the mirror. `keepShut`: a row that would follow its new folder's list to
 * somebody new is pinned too, for a move nobody was asked about (`archiveTwinMoves.js`).
 */
export function narrowForMoves(ctx, moves, { owner = true, names = new Set(), keepShut = false } = {}) {
  const set = judgingSet(ctx);
  if (set === null) return { ready: false, change: null };
  let rules = null;
  let lasting = null;
  let version = null;
  const pinned = [];
  for (const { from, to } of moves) {
    if (rules === null) {
      const member = ctx.access.memberRules(ctx.now);
      rules = judged(member.rules);
      // Where it goes is read without what only a record closes: that ends with the record, and the row stays.
      lasting = member.lasting === member.rules ? rules : judged(member.lasting);
    }
    const was = effectiveVisibility(from, rules.folders, rules.overrides);
    const there = visibilityOf(to, lasting.folders);
    const { rows } = ctx.access.set();
    const row = ctx.rows.byPath(from);
    const token = row?.noteId ?? row?.id;
    // A row's own list goes with it, so nothing has to be kept from the folder it lands in.
    const opens = keepShut && was !== `@#${token}` && opensToSomebodyNew(was, there, rows);
    const outcome = opens ? "narrow" : moveOutcome(was, there, rows, { owner, names });
    if (outcome === null || row === null) continue;
    const held = ctx.access.set().rows.find((record) => record.token === token && record.kind === row.kind) ?? null;
    // Its own access goes with it, so nobody is refused it; one with a list and no base is still written down as private.
    if (held?.base === "private" || (outcome !== "narrow" && was === `@#${token}`)) continue;
    // The first row that needs it stops the rest, so nothing has been written.
    if (outcome !== "narrow") return { ready: true, refused: outcome, change: null };
    version ??= Math.max(ctx.now, set.version + 1);
    ctx.access.writeRecord({ token, kind: row.kind, path: row.path, base: "private", grantees: held?.grantees ?? [] }, version);
    pinned.push({ rowId: row.id, base: "private" });
    rules = null;
  }
  if (pinned.length === 0) return { ready: true, change: null };
  keepRules(ctx, version);
  return { ready: true, version, change: { op: "narrowBases", record: { rows: pinned, baseVersion: set.version, version }, objectAt: version } };
}

/**
 * Pin the access a carried hidden row inherited from an ancestor left behind (`files.whole-folder-moves`): a hidden
 * row moved out from under a private folder into a visible one keeps its own copy of the deciding folder's setting
 * on its own record, before the move, so the move (and the mirror) carries it. Unlike `narrowForMoves`, this is not
 * a permission decision: a whole-folder archive carries hidden rows as they are, and the mover never chose them.
 */
export function pinCarriedAccess(ctx, moves) {
  const set = judgingSet(ctx);
  if (set === null) return { ready: false, change: null };
  // An access record's stored path is stale after an object move (moves never rewrite `ws_access.path`; rendering
  // reads the live row's path). Ancestors are matched by where they stand now, as the control plane does.
  const liveOf = ctx.access.liveOf();
  let rules = null;
  let lasting = null;
  let version = null;
  const pinned = [];
  for (const { from, to } of moves) {
    if (rules === null) {
      const member = ctx.access.memberRules(ctx.now);
      rules = judged(member.rules);
      lasting = member.lasting === member.rules ? rules : judged(member.lasting);
    }
    const was = effectiveVisibility(from, rules.folders, rules.overrides);
    const there = visibilityOf(to, lasting.folders);
    if (was === there || was === "team" || there === "private") continue;
    const row = ctx.rows.byPath(from);
    if (row === null) continue;
    const token = row.noteId ?? row.id;
    const held = set.rows.find((record) => record.token === token && record.kind === row.kind) ?? null;
    const ownSetting = held !== null && (held.base !== null || held.grantees.length > 0);
    // Its own setting renders as an exact note override for a file and as its folder rule for a folder.
    const ownVis = ownSetting
      ? (row.kind === "file" ? rules.overrides.get(from) : visibilityOf(from, rules.folders))
      : undefined;
    // Its own setting already travels with its record (by token) and keeps this visibility. A row that inherited
    // one, or one whose wider setting is narrowed only by a case-folded override from another row, needs a copy.
    if (ownSetting && was === ownVis) continue;
    // A narrowing override folding onto `from` (a sibling's private or listed note differing only by case) decides
    // this row's visibility when its own setting is wider or absent. Pin the narrower private base on its own
    // record, keeping the deciding override's grantees, so separating the fold pair never widens it to team.
    const overrideVal = overrideFor(rules.overrides, from);
    const overrideDecided = overrideVal !== undefined && overrideVal !== ownVis;
    let grantees = [];
    if (overrideDecided) {
      if (overrideVal !== "private") {
        const id = overrideVal.startsWith("@#") ? overrideVal.slice(2) : null;
        const rec = set.rows.find(
          (record) =>
            record.kind === "file" &&
            (record.token === id || fold(liveOf(record)) === fold(from)) &&
            memberVis(record) === overrideVal,
        );
        if (rec !== undefined) grantees = rec.grantees;
      }
    } else {
      let deciding = null;
      let decidingPath = null;
      for (const record of set.rows) {
        if (record.kind !== "folder") continue;
        const path = liveOf(record);
        if (path !== from && !from.startsWith(`${path}/`)) continue;
        if (!(record.base === "private" || (record.base !== "team" && record.grantees.length > 0))) continue;
        if (deciding === null || path.length > decidingPath.length) {
          deciding = record;
          decidingPath = path;
        }
      }
      if (deciding !== null) grantees = deciding.grantees;
      else if (was.startsWith("@#")) {
        const rec = set.rows.find((record) => record.token === was.slice(2));
        if (rec !== undefined) grantees = rec.grantees;
      }
    }
    version ??= Math.max(ctx.now, set.version + 1);
    ctx.access.writeRecord({ token, kind: row.kind, path: row.path, base: "private", grantees }, version);
    // The mirror copies the same base and grantees onto the carried row, so Convex readers keep the list.
    pinned.push({ rowId: row.id, base: "private", ...(grantees.length > 0 ? { grantees } : {}) });
    rules = null;
  }
  if (pinned.length === 0) return { ready: true, change: null };
  keepRules(ctx, version);
  return { ready: true, version, change: { op: "narrowBases", record: { rows: pinned, baseVersion: set.version, version }, objectAt: version } };
}

/**
 * Pin every live row a narrowing note override folds onto, before the row carrying that override moves
 * (`files.whole-folder-moves`): a private or listed note override narrows its case-folded twin only while it stands
 * at the folding path, so moving that row (or the folder holding it) aside must not widen the twin. Each covered
 * twin keeps its current visibility on its own record (base `private`, with the deciding override's grantees when it
 * was a list; `base: team` only to keep a covered folder's visible descendant open), on the object and in the
 * mirror. Fold matching uses the engine's own fold (NFC and lowercase) over the live rows, never SQLite `lower()`,
 * which folds ASCII only and does not normalize. A covered folder is pinned as its own folder rule, so every live
 * descendant whose visibility that rule would change is pinned to the visibility it had before. Rows under `from`
 * travel with it and are left to the move.
 */
export function pinFoldCoveredBy(ctx, from) {
  const set = judgingSet(ctx);
  if (set === null) return { ready: false, change: null };
  const member = ctx.access.memberRules(ctx.now);
  const rules = judged(member.rules);
  const leaving = (path) => path === from || path.startsWith(`${from}/`);
  const covers = member.rules.notes.filter((note) => note.visibility !== "team" && leaving(note.path));
  if (covers.length === 0) return { ready: true, change: null };
  const foldedCovers = new Set(covers.map((cover) => fold(cover.path)));
  const without = new PrivacyOverrides();
  for (const note of member.rules.notes) if (!leaving(note.path)) without.set(note.path, note.visibility);
  // full-scan-ok: one live-row pass per moved cover, matched in JS with the engine NFC+lowercase fold; SQLite lower() folds ASCII only and never normalizes, so an index on it would miss non-ASCII and normalization folds.
  const live = ctx.sql.exec("SELECT id, path, kind, note_id FROM ws_rows WHERE gone = 0").toArray();
  const targets = [];
  const seen = new Set();
  for (const row of live) {
    if (seen.has(row.id) || leaving(row.path) || !foldedCovers.has(fold(row.path))) continue;
    const now = effectiveVisibility(row.path, rules.folders, rules.overrides);
    if (now === "team") continue;
    if (effectiveVisibility(row.path, rules.folders, without) === now) continue;
    seen.add(row.id);
    targets.push({ row, desired: now });
  }
  if (targets.length === 0) return { ready: true, change: null };
  const depthOf = (path) => path.split("/").length;
  const byDepth = (a, b) => depthOf(a.row.path) - depthOf(b.row.path) || (a.row.path < b.row.path ? -1 : a.row.path > b.row.path ? 1 : 0);
  // Every covered row, and every live descendant of a covered folder row whose visibility a folder pin could change.
  const work = new Map(targets.map(({ row, desired }) => [row.id, { row, desired }]));
  for (const { row } of targets) {
    if (row.kind !== "folder") continue;
    const prefix = `${row.path}/`;
    for (const child of live) {
      if (!child.path.startsWith(prefix) || leaving(child.path) || work.has(child.id)) continue;
      work.set(child.id, { row: child, desired: effectiveVisibility(child.path, rules.folders, rules.overrides) });
    }
  }
  // Judge the after state without the leaving overrides: every pin written is mirrored in this local rendering.
  const simFolders = rules.folders.map((folder) => ({ ...folder }));
  const simOverrides = new PrivacyOverrides();
  for (const note of member.rules.notes) if (!leaving(note.path)) simOverrides.set(note.path, note.visibility);
  const liveOf = ctx.access.liveOf();
  const version = Math.max(ctx.now, set.version + 1);
  const pinned = [];
  for (const { row, desired } of [...work.values()].sort(byDepth)) {
    const current = effectiveVisibility(row.path, simFolders, simOverrides);
    if (current === desired) continue;
    const token = row.note_id ?? row.id;
    let grantees = [];
    let vis = desired;
    if (desired.startsWith("@#")) {
      const id = desired.slice(2);
      const rec = set.rows.find(
        (record) =>
          (record.token === id || fold(liveOf(record)) === fold(row.path)) &&
          memberVis(record) === desired,
      );
      if (rec !== undefined) grantees = rec.grantees;
      vis = grantees.length > 0 ? `@#${token}` : "private";
    }
    const base = vis === "team" ? "team" : "private";
    ctx.access.writeRecord({ token, kind: row.kind, path: row.path, base, grantees }, version);
    if (row.kind === "folder") {
      const at = simFolders.findIndex((folder) => folder.prefix === row.path);
      if (at >= 0) simFolders[at] = { prefix: row.path, vis };
      else simFolders.push({ prefix: row.path, vis });
    } else simOverrides.set(row.path, vis);
    pinned.push({ row, base, grantees });
  }
  if (pinned.length === 0) return { ready: true, change: null };
  keepRules(ctx, version);
  return {
    ready: true,
    version,
    change: {
      op: "narrowBases",
      record: {
        rows: pinned.map(({ row, base, grantees }) => ({ rowId: row.id, base, ...(grantees.length > 0 ? { grantees } : {}) })),
        baseVersion: set.version,
        version,
      },
      objectAt: version,
    },
  };
}

/** `ws.write.narrowMoves`: `{moves: [{from, to}]}`. Answers `{ok, version, pinned}`, or `NOT_READY`. */
export function narrowMoves(ctx, body) {
  if (!Array.isArray(body.moves) || body.moves.length === 0 || body.moves.length > MAX_MOVES) throw new WriteOpRefused("a narrowing names its moves");
  for (const move of body.moves) {
    if (!move || !text(move.from) || !text(move.to)) throw new WriteOpRefused("a move names where from and where to");
  }
  const result = narrowForMoves(ctx, body.moves);
  if (!result.ready) return { answer: { ok: false, code: "NOT_READY" }, change: null, narrows: false };
  if (result.change === null) return { answer: { ok: true, version: ctx.access.set().version, pinned: 0 }, change: null, narrows: false };
  return {
    answer: { ok: true, version: result.version, pinned: result.change.record.rows.length },
    change: result.change,
    narrows: WAIT_FOR_MIRROR,
    rules: true,
  };
}
