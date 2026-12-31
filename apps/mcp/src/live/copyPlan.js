/**
 * Who may open a copy, decided before any of it is written (`fileCopy.js`).
 *
 * A copy follows its new folder: whoever opens that folder opens the copy, and the person was told who that is before
 * they made it (Seyi, 2026-12-24). Except, for each copied note not open to the whole team:
 *
 *  - in a folder open to the whole team, an owner's copy is made private to owners, as a move there is;
 *  - anybody else's copy there is refused, and nothing is copied: private to owners, they would lose it;
 *  - a note in a group chat's folder is copied only within it: anywhere else is refused, for everybody.
 *
 * A folder's own setting is judged the same way, so a held-back subfolder's name is held back in the copy too.
 *
 * Where a caller may put a copy is where they may make a note: a folder open to the team, or one they hold the list of.
 */

import { canSee, effectiveVisibility, hasOverride, sealedCovers, visibilityOf } from "../privacy/engine.js";

export const COPY_NOT_ALLOWED = "You can't copy this here, because some people here can't open the original.";
export const CHAT_COPY_NOT_ALLOWED = "You can't copy this here, because some people here aren't in its group chat.";

/** Whether the caller may add a note at every destination. Says nothing about what is there. */
function mayAdd({ pairs, scope, groups, readOnlyAt }, { rules, overrides }) {
  return pairs.every(({ destination }) => {
    // Asked of owners too: a group chat's folder opens by name alone.
    if (!canSee(destination, scope, rules, overrides, groups) || readOnlyAt(destination)) return false;
    if (scope === "private") return true;
    const folder = visibilityOf(destination, rules);
    // A setting left at a free name is somebody else's: a note made there would take it.
    return (folder === "team" || groups.has(folder)) && !hasOverride(overrides, destination);
  });
}

/** The copied folders holding something copied, with what each was seen as: `from` itself, then those with a setting. */
function copiedFolders({ from, to, folder, pairs }, { rules }) {
  if (!folder) return [];
  const nested = rules
    .map((rule) => rule.prefix)
    .filter((prefix) => prefix.startsWith(`${from}/`) && pairs.some((pair) => pair.source.startsWith(`${prefix}/`)))
    .sort((a, b) => a.length - b.length);
  return [from, ...new Set(nested)].map((path) => ({ destination: `${to}${path.slice(from.length)}`, was: visibilityOf(path, rules) }));
}

/**
 * Decides the whole copy: `{folders, files, tierOf}`, the copied folders and files to make private before anything is
 * written, outermost folder first, and the tier each copy is written for; or `{refused, message}`.
 *
 * @param {{from: string, to: string, folder: boolean, into: boolean, pairs: {source: string, destination: string}[], scope: string, groups: Set<string>, readOnlyAt: (path: string) => boolean}} copying
 */
export function planCopy(copying, state) {
  if (!mayAdd(copying, state)) return { refused: "forbidden" };
  const { rules, overrides } = state;
  const owner = copying.scope === "private";
  const held = copying.pairs.map(({ source, destination }) => ({
    destination,
    // Asked of each: a chat's folder can sit inside the one copied.
    fromChat: sealedCovers(source, rules),
    was: effectiveVisibility(source, rules, overrides),
    there: effectiveVisibility(destination, rules, overrides),
  }));
  // Where nothing is at the copy's name yet, a setting there only waits: left by a copy that stopped part way, it runs
  // out an hour later. What such a one closes is closed again here, or the copy would open when it does.
  const lasting = copying.into ? rules : rules.filter(({ prefix }) => prefix !== copying.to && !prefix.startsWith(`${copying.to}/`));
  const opens = (was, path, there) => was !== "team" && (there === "team" || visibilityOf(path, lasting) === "team");
  if (held.some(({ fromChat, was, there }) => fromChat && was !== there)) return { refused: "copy_not_allowed", message: CHAT_COPY_NOT_ALLOWED };
  if (!owner && held.some(({ destination, was, there }) => opens(was, destination, there))) return { refused: "copy_not_allowed", message: COPY_NOT_ALLOWED };
  const folders = [];
  const under = (path) => folders.some((folder) => path.startsWith(`${folder}/`));
  for (const { destination, was } of copiedFolders(copying, state)) {
    if (!under(destination) && opens(was, destination, visibilityOf(destination, rules))) folders.push(destination);
  }
  const files = held.filter(({ destination, was, there }) => !under(destination) && opens(was, destination, there)).map(({ destination }) => destination);
  const closed = new Set(files);
  const there = new Map(held.map((note) => [note.destination, note.there]));
  return { folders, files, tierOf: (path) => (closed.has(path) || under(path) || there.get(path) === "private" ? "private" : "team") };
}
