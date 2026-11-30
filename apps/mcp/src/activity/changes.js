/**
 * The change feed: which recorded actions change a file tree, the hint an
 * open tree is sent, and the `list_changes` tool. Moved verbatim out of
 * `src/index.js`; recording a change, which decides audiences through the
 * privacy engine, stays beside it.
 */

import { AUDIT_PREFIX } from "../../../../packages/shared/src/storageLayout.cjs";
import { getWithLegacyFallback } from "../storageLayout.js";
import { listAllKeysWithLegacy } from "../notes/storage.js";
import { toolError, toolText } from "../tools/results.js";
import { frontMatterBlock } from "../notes/format.js";
import { isEncryptedNote } from "../encryption.js";
import { readsBetween, storageBudget } from "../live/readLog.js";
import { readFilterFor } from "../live/storedReads.js";
import { canSee, readsByOtherRulesOf, sealedCovers } from "../privacy/engine.js";

/**
 * The changes that alter a context's file tree — something created, moved,
 * removed or re-scoped. A save to a note that already exists is not one: it
 * changes words, not the tree, and every keystroke of a live edit must not
 * send every console viewing the context to re-list it.
 */
export const TREE_ACTIONS = new Set([
  "create_note",
  "meeting_note",
  "save_context",
  "inbox_capture",
  "archive_note",
  "move_note",
  "move_notes",
  "move_folder",
  "set_visibility",
  "set_folder_visibility",
]);

/**
 * Whether a recorded change should send the tree hint: a change to the tree's
 * shape (`TREE_ACTIONS`), or a save that changed a note's front matter.
 *
 * The second is not a change of shape, but it is what a project List and a
 * Board are drawn from: an agent setting a project's status or making a
 * folder a project changed nothing a console would otherwise hear about until
 * its five-minute pass, so the List sat on the old value ("the projects UI
 * is not updating in real time", 2026-10-07). Body edits still send nothing;
 * front matter changes a handful of times in a note's life, keystrokes do not.
 */
export function sendsTreeHint(action, details) {
  if (TREE_ACTIONS.has(action)) return true;
  return action === "update_note" && details?.front_matter_changed === true;
}

/**
 * Whether a save changed the front matter a note opens with — gained it, lost
 * it or edited it. False for a create (that is a tree change already) and for
 * a sealed note, whose stored form is an envelope that differs on every save
 * and whose properties no list reads.
 */
export function frontMatterChanged(before, after) {
  if (typeof before !== "string" || typeof after !== "string") return false;
  if (isEncryptedNote(before) || isEncryptedNote(after)) return false;
  return frontMatterBlock(before) !== frontMatterBlock(after);
}

/**
 * The paths a tree change should be judged by, and any visibility it had
 * before that the paths alone no longer show.
 *
 * Judged after the change, so a move's SOURCE is left out unless the change
 * recorded what it was: after the move the source reads as its folder's
 * default, which for a note held back from a shared folder is `team` — and
 * telling the team would date a private note's move. What the destination
 * shows, the tool's own `source_visibility`, and a visibility change's
 * `from`/`to` are exact. A source's readers the change does not name learn of
 * it at their console's next periodic walk: late, never leaked.
 */
export function treeHintOf(action, paths, details) {
  const known = [];
  const add = (value) => {
    if (typeof value === "string") known.push(value);
  };
  if (details && typeof details === "object") {
    add(details.source_visibility);
    if (action === "set_visibility" || action === "set_folder_visibility") {
      add(details.from);
      add(details.to);
    }
  }
  switch (action) {
    case "move_note":
    case "archive_note":
    case "move_folder":
      return { paths: paths.length === 2 ? [paths[1]] : paths, known };
    case "move_notes": {
      const moved = typeof details?.moved === "number" ? details.moved : paths.length / 2;
      const pairs = paths.slice(0, moved * 2).filter((_, index) => index % 2 === 1);
      return { paths: [...pairs, ...paths.slice(moved * 2)], known };
    }
    default:
      return { paths, known };
  }
}

/** How far back `list_changes` with `reads: true` looks for stored reads. */
const LIST_READS_SPAN_MS = 7 * 24 * 60 * 60_000;

export async function toolListChanges(store, scope, rules, overrides, limitArg, { reads = false } = {}) {
  const parsedLimit = Number.isInteger(limitArg) ? limitArg : 20;
  if (parsedLimit < 1 || parsedLimit > 100) return toolError("limit must be between 1 and 100");
  const readLines = reads ? await storedReadLines(store, scope, rules, overrides, parsedLimit) : { lines: [], truncated: false };
  const keys = (await listAllKeysWithLegacy(store, AUDIT_PREFIX)).sort((a, b) => b.key.localeCompare(a.key));
  const visible = [];
  // A reader judged by somebody else's rules (a guest, a Tex guest chat) sees a record only when every path it names
  // is one their own names see today: `team_visible` was decided for the workspace's members, not for them.
  const judged = scope !== "private" && readsByOtherRulesOf(rules);
  // Recent privacy migrations can create long runs of team-hidden records.
  // Read small audit batches concurrently while preserving newest-first order.
  for (let start = 0; start < keys.length && visible.length < parsedLimit; start += 50) {
    const batch = keys.slice(start, start + 50);
    const entries = await Promise.all(
      batch.map(async ({ key }) => {
        const obj = await getWithLegacyFallback(store, key);
        if (!obj) return null;
        try {
          return JSON.parse(await obj.text());
        } catch {
          return null;
        }
      })
    );
    for (const entry of entries) {
      if (!entry) continue;
      // A record about a sealed path is nobody's by role, an owner's included (`privacy/engine.js` `sealedCovers`).
      if (Array.isArray(entry.paths) && entry.paths.some((path) => typeof path === "string" && sealedCovers(path, rules))) continue;
      if (scope !== "private") {
        // Only an immutable event-time decision may expose audit paths to a
        // team connection. Legacy records without the flag fail closed.
        if (entry.details?.team_visible !== true) continue;
        if (judged && !(Array.isArray(entry.paths) && entry.paths.every((path) => typeof path === "string" && canSee(path, scope, rules, overrides)))) continue;
      }
      visible.push(entry);
      if (visible.length >= parsedLimit) break;
    }
  }
  const lines = visible.map((entry) => {
    const pathText = entry.paths.join(" → ");
    const count = entry.details?.count ? ` (${entry.details.count} objects)` : "";
    // Its own writes named as such: a texted "your last edit was 10:03" was Tex's own save (2026-10-27).
    const mine = entry.actor_client_id != null && entry.actor_client_id === store.actor?.clientId ? " (by you, this assistant)" : "";
    return { at: entry.at, text: `${entry.at} — ${entry.action}${count}${mine} — ${pathText}` };
  });
  // Without reads, exactly the audit's own newest-first order, as before.
  const merged = (reads ? [...lines, ...readLines.lines].sort((a, b) => String(b.at).localeCompare(String(a.at))) : lines)
    .slice(0, parsedLimit)
    .map((line) => line.text);
  if (readLines.truncated) merged.push("(older reads were not all gathered; ask again to read further)");
  if (!merged.length) return toolText(reads ? "(no visible changes or reads)" : "(no visible changes)");
  return toolText(merged.join("\n"));
}

/**
 * The last week of stored reads (`live/readLog.js`) as `list_changes` lines,
 * filtered for this connection exactly as a replay is.
 */
async function storedReadLines(store, scope, rules, overrides, limit) {
  const now = Date.now();
  const visible = await readFilterFor(store, scope, rules, overrides);
  const budget = storageBudget(Number.isFinite(store.searchSubrequestBudget) ? store.searchSubrequestBudget : 40);
  const { reads, truncated } = await readsBetween(store, { from: now - LIST_READS_SPAN_MS, to: now, budget, visible });
  const lines = reads.slice(-limit).map((read) => {
    const at = new Date(read.at).toISOString();
    const who = read.by && read.via ? `${read.by}'s ${read.via}` : read.via || read.by || "an AI client";
    return { at, text: `${at} — read (${read.tool}) by ${who} — ${read.path}` };
  });
  return { lines, truncated };
}
