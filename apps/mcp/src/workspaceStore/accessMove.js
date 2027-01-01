/**
 * A move's narrowing, decided in the workspace object: a row moved from a narrower place into a folder open to the whole team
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

import { effectiveVisibility, overrideFor, ownOverride, PrivacyOverrides, visibilityOf } from "../privacy/engine.js";
import { moveOutcome, opensToSomebodyNew } from "../privacy/landing.js";
import { judgingSet, keepRules, WAIT_FOR_MIRROR } from "./accessWrite.js";
import { WriteOpRefused } from "./writeRefusal.js";

const MAX_MOVES = 500;
const text = (value) => typeof value === "string" && value !== "" && value.length <= 1024 && !value.includes("\0");
const fold = (path) => path.normalize("NFC").toLowerCase();
/** What a record renders as to a member (`visibilityFor`). */
const memberVis = (record) =>
  record.base === "team" ? "team" : record.grantees.length > 0 ? `@#${record.token}` : "private";
/** What a record renders as to a guest (`visibilityFor`, guest audience). */
const guestVis = (record) => (record.grantees.length > 0 ? `@#${record.token}` : "private");
/** The engine's own ordering: private is inside every group and every group inside team. */
const reach = (visibility) => (visibility === "team" ? 2 : visibility === "private" ? 0 : 1);
/** Whether moving would widen a row (or change its list token) relative to its visibility before. */
function needsPin(before, after) {
  if (before.m === after.m && before.g === after.g) return false;
  const wider = reach(after.m) > reach(before.m) || reach(after.g) > reach(before.g);
  const swapped =
    (reach(after.m) === reach(before.m) && after.m !== before.m) ||
    (reach(after.g) === reach(before.g) && after.g !== before.g);
  return wider || swapped;
}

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
 * Pin the access a carried hidden row inherited from an ancestor left behind: a hidden
 * row moved out from under a private folder into a visible one keeps its own copy of the deciding folder's setting
 * on its own record, before the move, so the move (and the mirror) carries it. Unlike `narrowForMoves`, this is not
 * a permission decision: a whole-folder archive carries hidden rows as they are, and the mover never chose them.
 */
export function pinCarriedAccess(ctx, moves, { member: given = null } = {}) {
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
      const member = given ?? ctx.access.memberRules(ctx.now);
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
      ? (row.kind === "file" ? ownOverride(rules.overrides, from) : visibilityOf(from, rules.folders))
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
 * Pin every live row whose access would widen when `from` moves to `to` under a whole-folder move or
 * carry: a narrowing note override folds onto its case/home-folded twin only while both
 * stand at folding paths, so either side leaving can widen the other, and leaving a folder's rules can drop a list
 * from a row that travels. For both the member and the guest audience, work out each candidate row's visibility
 * before and after the move (with the leaving rules renamed to `to`), pin rows that would widen (or change list
 * token) to the pair of visibilities they had before, and when a covered folder row is pinned also pin any live
 * descendant the new folder rule would change back to its own visibility before. A written record is chosen to
 * render the before pair: `base: team` with a list for (team, token), `base: private` with the deciding list for
 * tokens, or no list for private. Fold matching uses the engine's own fold (NFC and lowercase) over one live-row
 * pass, never SQLite `lower()`, which folds ASCII only and does not normalize. Pins are written on the object and
 * mirrored in `narrowBases`.
 *
 * `sees`: what the person who asked for the move can see. A row they see follows its new folder, as their move of it
 * alone would, unless a folded twin's override narrowed it where it was or would open it where it lands; a row they
 * cannot see keeps what it had.
 */
export function pinFoldCoveredBy(ctx, from, to = from, { sees = null } = {}) {
  const set = judgingSet(ctx);
  if (set === null) return { ready: false, change: null };
  const member = ctx.access.memberRules(ctx.now);
  const rulesM = member.rules;
  const rulesG = ctx.access.render("guest", undefined, ctx.now) ?? { folders: [], notes: [] };
  const leaving = (path) => path === from || path.startsWith(`${from}/`);
  const mapPath = (path) => (path === from ? to : path.startsWith(`${from}/`) ? `${to}${path.slice(from.length)}` : path);
  // full-scan-ok: one live-row pass per moved carry, matched in JS with the engine NFC+lowercase fold; SQLite lower() folds ASCII only and never normalizes, so an index on it would miss non-ASCII and normalization folds.
  const live = ctx.sql.exec("SELECT id, path, kind, note_id FROM ws_rows WHERE gone = 0").toArray();
  const leavingFolders = new Set(live.filter((row) => row.kind === "folder" && leaving(row.path)).map((row) => row.path));
  const mapRules = (rules) => ({
    folders: rules.folders.map((folder) => ({
      prefix: leavingFolders.has(folder.prefix) ? mapPath(folder.prefix) : folder.prefix,
      visibility: folder.visibility,
    })),
    notes: rules.notes.map((note) => ({
      path: leaving(note.path) ? mapPath(note.path) : note.path,
      visibility: note.visibility,
    })),
  });
  const jm = judged(rulesM);
  const jg = judged(rulesG);
  const tM = mapRules(rulesM);
  const tG = mapRules(rulesG);
  const jmt = judged(tM);
  const jgt = judged(tG);
  // Leaving rows may widen from a non-leaving folded override; outside rows from a leaving one.
  const leavingFolds = new Set(
    [...rulesM.notes, ...rulesG.notes]
      .filter((note) => note.visibility !== "team" && leaving(note.path))
      .map((note) => fold(note.path)),
  );
  const pairAt = (rules, path) => ({
    m: effectiveVisibility(path, rules.m.folders, rules.m.overrides),
    g: effectiveVisibility(path, rules.g.folders, rules.g.overrides),
  });
  const byTwin = (rules, path) => rules.some(({ overrides }) => {
    const decided = overrideFor(overrides, path);
    return decided !== undefined && decided !== ownOverride(overrides, path);
  });
  const beforeRules = { m: jm, g: jg };
  const afterRules = { m: jmt, g: jgt };
  const candidates = [];
  for (const row of live) {
    const moving = leaving(row.path);
    if (!moving && !leavingFolds.has(fold(row.path))) continue;
    const before = pairAt(beforeRules, row.path);
    const after = pairAt(afterRules, moving ? mapPath(row.path) : row.path);
    if (!needsPin(before, after)) continue;
    if (moving && sees !== null && sees(row.path) && !byTwin([jm, jg], row.path) && !byTwin([jmt, jgt], mapPath(row.path))) continue;
    candidates.push({ row, before });
  }
  if (candidates.length === 0) return { ready: true, change: null };
  const depthOf = (path) => path.split("/").length;
  const byDepth = (a, b) => depthOf(a.row.path) - depthOf(b.row.path) || (a.row.path < b.row.path ? -1 : a.row.path > b.row.path ? 1 : 0);
  // Rows that move, and descendants of a covered folder row whose new folder rule would change their visibility.
  const work = new Map(candidates.map(({ row, before }) => [row.id, { row, desired: before }]));
  for (const { row } of candidates) {
    if (row.kind !== "folder") continue;
    const prefix = `${row.path}/`;
    for (const child of live) {
      if (!child.path.startsWith(prefix) || work.has(child.id)) continue;
      work.set(child.id, { row: child, desired: pairAt(beforeRules, child.path) });
    }
  }
  const simM = { folders: jmt.folders.map((folder) => ({ ...folder })), overrides: new PrivacyOverrides() };
  for (const note of tM.notes) simM.overrides.set(note.path, note.visibility);
  const simG = { folders: jgt.folders.map((folder) => ({ ...folder })), overrides: new PrivacyOverrides() };
  for (const note of tG.notes) simG.overrides.set(note.path, note.visibility);
  const liveOf = ctx.access.liveOf();
  const version = Math.max(ctx.now, set.version + 1);
  const pinned = [];
  const granteesFor = (token, row) => {
    const id = token.slice(2);
    const rec = set.rows.find(
      (record) =>
        record.token === id ||
        (fold(liveOf(record)) === fold(row.path) &&
          (memberVis(record) === token || guestVis(record) === token)),
    );
    return rec === undefined ? [] : rec.grantees;
  };
  const mergedGrantees = (lists) => {
    const byKey = new Map();
    for (const list of lists) for (const grantee of list) byKey.set(`${grantee.kind}:${grantee.id}`, grantee);
    return [...byKey.values()];
  };
  const recordFor = (desired, row) => {
    const token = desired.m.startsWith("@#") ? desired.m : desired.g.startsWith("@#") ? desired.g : null;
    if (desired.m === "team" && !token) return { base: "team", grantees: [] };
    if (desired.m === "team" && token) return { base: "team", grantees: granteesFor(token, row) };
    if (desired.m === "private" && !token) return { base: "private", grantees: [] };
    const lists = [];
    if (desired.m.startsWith("@#")) lists.push(granteesFor(desired.m, row));
    if (desired.g.startsWith("@#") && desired.g !== desired.m) lists.push(granteesFor(desired.g, row));
    const grantees = mergedGrantees(lists);
    return { base: "private", grantees };
  };
  const representable = (desired) => {
    const tokenM = desired.m.startsWith("@#");
    const tokenG = desired.g.startsWith("@#");
    if (!tokenM && !tokenG) return desired.m === "team" || desired.m === "private";
    if (desired.m === "team" && tokenG) return true;
    return tokenM && tokenG && desired.m === desired.g;
  };
  const planned = [];
  for (const { row, desired } of [...work.values()].sort(byDepth)) {
    const atPath = leaving(row.path) ? mapPath(row.path) : row.path;
    const currentM = effectiveVisibility(atPath, simM.folders, simM.overrides);
    const currentG = effectiveVisibility(atPath, simG.folders, simG.overrides);
    if (currentM === desired.m && currentG === desired.g) continue;
    // A single record cannot render (member token, guest private), a (private, token) pair, or two different
    // member and guest tokens: refuse before writing anything rather than widen the guest audience or copy a
    // foreign list onto this row.
    if (!representable(desired)) return { ready: false, change: null };
    const token = row.note_id ?? row.id;
    const { base, grantees } = recordFor(desired, row);
    const writtenM = base === "team" ? "team" : grantees.length > 0 ? `@#${token}` : "private";
    const writtenG = grantees.length > 0 ? `@#${token}` : "private";
    if (reach(writtenM) > reach(desired.m) || reach(writtenG) > reach(desired.g)) return { ready: false, change: null };
    planned.push({ row, base, grantees });
    for (const [sim, vis] of [[simM, writtenM], [simG, writtenG]]) {
      if (row.kind === "folder") {
        const at = sim.folders.findIndex((folder) => folder.prefix === atPath);
        if (at >= 0) sim.folders[at] = { prefix: atPath, vis };
        else sim.folders.push({ prefix: atPath, vis });
      } else sim.overrides.set(atPath, vis);
    }
  }
  if (planned.length === 0) return { ready: true, change: null };
  for (const { row, base, grantees } of planned) {
    const token = row.note_id ?? row.id;
    ctx.access.writeRecord({ token, kind: row.kind, path: row.path, base, grantees }, version);
    pinned.push({ row, base, grantees });
  }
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
