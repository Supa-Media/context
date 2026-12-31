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
 */

import { effectiveVisibility, PrivacyOverrides, visibilityOf } from "../privacy/engine.js";
import { moveOutcome, opensToSomebodyNew } from "../privacy/landing.js";
import { judgingSet, keepRules, WAIT_FOR_MIRROR } from "./accessWrite.js";
import { WriteOpRefused } from "./writeRefusal.js";

const MAX_MOVES = 500;
const text = (value) => typeof value === "string" && value !== "" && value.length <= 1024 && !value.includes("\0");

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
