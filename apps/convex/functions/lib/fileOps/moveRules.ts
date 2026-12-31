/**
 * Where a copy may land, and the rules two folders may leave on one path.
 *
 * Split out of `lib/fileOps.ts`, which re-exports it; that file's header holds
 * the rules every operation keeps.
 */

import {
  type PrivacyRule,
  type Visibility, narrowerVisibility,
  hasOverride,
  visibilityOf,
} from "../privacy";
import { type Clearance } from "../clearance";
import { notFound } from "./errors";

/**
 * May this caller write here, and be told what is already here?
 *
 * The gateway's `move_note` asks exactly this, in exactly this way, and three
 * earlier answers on this branch were wrong in three different directions:
 *
 *  - `canSee(destination)` alone. A move carries the source's exception onto
 *    the destination so the note keeps its visibility, which made the check
 *    true for ANY destination — a note the owner had shared out of a private
 *    folder was a key that opened every folder.
 *  - `canSee` plus `folderVisibleAtScope(parentOf(destination))`.
 *    `folderVisibleAtScope` answers "should this folder appear in the tree",
 *    and it says yes when ANY `team` exception exists anywhere beneath it —
 *    that is its documented job, so a folder is reachable in the tree the
 *    moment one note in it is shared. Reusing it as a write predicate reopened
 *    the whole subtree: one shared note under `2-areas/deep/sub/` made every
 *    path under `2-areas/` probeable again.
 *  - And it skipped the bucket root entirely, because `parentOf` returns `""`
 *    there and the check was guarded on that. The root is where `index.md`,
 *    `privacy.md` and `todo.md` live; a team caller could probe them and, on a
 *    bucket without one, create `index.md` — the front page the product says it
 *    never generates.
 *
 * So the question is asked of the destination path itself, against the folder
 * defaults as they will stand, and it has one answer at the root as everywhere
 * else: no rule reaches it, so it is private, so a team caller may not land
 * there. `visibilityOf` rather than `effectiveVisibility` because an exception
 * is about one note and this is about a place — and a destination that already
 * carries an exception is refused outright, so a caller can never land on a
 * note whose visibility is unusual, nor learn from the attempt that it is.
 *
 * The cost, which is a real behaviour change: a team caller can no longer move
 * or rename a shared note that lives inside a private folder, because the place
 * it would land is private even though the note is not. The gateway has always
 * refused that, and every time this branch has diverged from the gateway it has
 * been the branch that was wrong.
 */
export function assertDestinationsVisible(
  destinations: readonly string[],
  clearance: Clearance,
  rules: readonly PrivacyRule[],
  overrides: ReadonlyMap<string, Visibility>,
): void {
  for (const destination of destinations) {
    if (clearance.scope === "private") continue;
    // The place, then the note that may already be in it.
    //
    // `visibilityOf` and not `effectiveVisibility`: they differ only when the
    // destination carries an exception, and the line below refuses that case
    // outright — so swapping them changes no outcome, which is measured rather
    // than assumed. They are kept apart because they answer different
    // questions, and the second is what stops a caller landing on a note whose
    // visibility is unusual.
    //
    // It does NOT stop them learning that one is there. A refusal where a free
    // name would have succeeded says an exception exists at that path, and that
    // is inherent to per-note exceptions rather than a hole here: `writeFile`
    // has the same shape and says so, and the gateway's `move_note` has it too.
    // An earlier version of this comment claimed otherwise. What is bounded is
    // the folder: the line above means a caller can only learn this about
    // places they may already write.
    //
    // No plumbing check: `assertWritablePath` has already refused a reserved
    // `to`, and every destination is `to` plus a suffix taken from a source key
    // the walk kept, which filtered plumbing out. A dot segment cannot appear.
    // Instrumented before this was written, rather than after.
    if (visibilityOf(destination, rules) !== "team") throw notFound();
    if (hasOverride(overrides, destination)) throw notFound();
  }
}

/**
 * One rule per prefix, and the more private of a pair wins.
 *
 * A rename can land a rule on a prefix that already had one - move `src` onto
 * `dst` when `src/hr` and `dst/hr` both carry rules - and the manifest then
 * holds two lines for the same folder with opposite visibility. `visibilityOf`
 * takes the first of equal length and `renderPrivacyRulesBlock`'s sort is
 * stable, so whichever it is survives the round trip and the file says two
 * things at once. Measured: `1-projects/dst/hr` emitted as both `team` and
 * `private`.
 *
 * The collision has no right answer - the arriving folder and the one already
 * there both have a claim - so it is resolved in the only direction that
 * cannot leak: the narrower of the two survives.
 *
 * That used to be spelled `existing.vis === "team" && rule.vis === "private"`,
 * which was the same thing while there were two values and stopped being it
 * the day a rule could name a group. Nothing in that test narrows `team` to a
 * group, and nothing narrows a group to `private`, so renaming a folder whose
 * subfolder was held back to `@supa-leads` over one whose matching subfolder
 * was `team` kept `team` - every note under it readable by the whole
 * workspace, from a rename. `narrowerVisibility` is the engine's own order and
 * is identical to the old test on the two tiers.
 */
export function oneRulePerPrefix(rules: readonly PrivacyRule[]): PrivacyRule[] {
  const byPrefix = new Map<string, PrivacyRule>();
  for (const rule of rules) {
    const existing = byPrefix.get(rule.prefix);
    if (existing === undefined) {
      byPrefix.set(rule.prefix, rule);
      continue;
    }
    const narrower = narrowerVisibility(existing.vis, rule.vis);
    // Keep the rule object whose value won, and prefer the incumbent on a tie
    // so the pass stays stable. Two different groups narrow to `private`, which
    // is neither rule's object - it is written as a fresh one rather than
    // dropped, because "neither claim survives" must still leave a rule.
    if (narrower === existing.vis) continue;
    byPrefix.set(rule.prefix, narrower === rule.vis ? rule : { prefix: rule.prefix, vis: narrower as Visibility });
  }
  return [...byPrefix.values()];
}

