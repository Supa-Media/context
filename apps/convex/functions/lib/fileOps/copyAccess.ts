/**
 * Who may open a copy, decided before a byte of it is written.
 *
 * A copy follows its new folder: whoever opens that folder opens the copy, and the person was told who that is before
 * they made it (`nodes/opening.ts`; Seyi, 2026-12-24). Except, for each copied note not open to the whole team:
 *
 *  - in a folder open to the whole team, an owner's copy is made private to owners, as a move there is;
 *  - anybody else's copy there is refused, and nothing is copied: private to owners, they would lose it;
 *  - a note in a group chat's folder is copied only within it: anywhere else is refused, for everybody.
 *
 * A folder's own setting is judged the same way, so a held-back subfolder's name is held back in the copy too.
 *
 * Where a caller may put a copy is where they may make a note (`writing.ts`): a folder open to the team, or one they
 * hold the list of. Moves keep their own check (`moveRules.ts`).
 */

import { type Visibility, canSee, effectiveVisibility, hasOverride, sealedCovers, visibilityOf } from "../privacy";
import type { Clearance } from "../clearance";
import { FileOpError, notFound } from "./errors";
import type { PrivacyState } from "./privacyState";
import { CHAT_COPY_NOT_ALLOWED, COPY_NOT_ALLOWED } from "./refusals";

export interface CopyPlan {
  /** Copied folders to make private, outermost first, before anything is written. */
  folders: string[];
  /** Copied files to make private, each just before it is written. */
  files: ReadonlySet<string>;
}

interface Copying {
  from: string;
  to: string;
  folder: boolean;
  pairs: readonly { source: string; destination: string }[];
  clearance: Clearance;
  /** Whether someone who isn't an owner may copy into a folder shared by a list (`files.copy-into-shared`). */
  intoShared: boolean;
}

/** Refuse a destination the caller may not add a note to, in the words for a note that is not there. */
function assertMayAdd(copying: Copying, state: PrivacyState): void {
  const { scope, names } = copying.clearance;
  for (const { destination } of copying.pairs) {
    // Asked of owners too: a group chat's folder opens by name alone.
    if (!canSee(destination, scope, state.rules, state.overrides, names)) throw notFound();
    if (scope === "private") continue;
    const folder = visibilityOf(destination, state.rules);
    if (folder !== "team" && !(copying.intoShared && names.has(folder))) throw notFound();
    // A setting left at a free name: `assertDestinationsVisible` says why it is refused.
    if (hasOverride(state.overrides, destination)) throw notFound();
  }
}

/** The copied folders holding something copied, with what each was seen as: `from` itself, then those with a setting. */
function copiedFolders(copying: Copying, state: PrivacyState): { destination: string; was: Visibility }[] {
  if (!copying.folder) return [];
  const { from, to, pairs } = copying;
  const nested = state.rules
    .map((rule) => rule.prefix)
    .filter((prefix) => prefix.startsWith(`${from}/`) && pairs.some((pair) => pair.source.startsWith(`${prefix}/`)))
    .sort((a, b) => a.length - b.length);
  return [from, ...new Set(nested)].map((path) => ({
    destination: `${to}${path.slice(from.length)}`,
    was: visibilityOf(path, state.rules),
  }));
}

/** Decide the whole copy, or refuse it. Nothing is written here. */
export function planCopyAccess(copying: Copying, state: PrivacyState): CopyPlan {
  assertMayAdd(copying, state);
  const owner = copying.clearance.scope === "private";
  const fromChat = sealedCovers(copying.from, state.rules);
  const held = copying.pairs.map((pair) => ({
    ...pair,
    was: effectiveVisibility(pair.source, state.rules, state.overrides),
    there: effectiveVisibility(pair.destination, state.rules, state.overrides),
  }));
  const staysPrivate = (was: Visibility, there: Visibility) => was !== "team" && there === "team";
  if (held.some((note) => (fromChat && note.was !== note.there) || (!owner && staysPrivate(note.was, note.there)))) {
    throw new FileOpError("COPY_NOT_ALLOWED", fromChat ? CHAT_COPY_NOT_ALLOWED : COPY_NOT_ALLOWED);
  }

  const folders: string[] = [];
  const under = (path: string) => folders.some((folder) => path.startsWith(`${folder}/`));
  for (const folder of copiedFolders(copying, state)) {
    if (!under(folder.destination) && staysPrivate(folder.was, visibilityOf(folder.destination, state.rules))) folders.push(folder.destination);
  }
  const files = new Set(held.filter((note) => !under(note.destination) && staysPrivate(note.was, note.there)).map((note) => note.destination));
  return { folders, files };
}
