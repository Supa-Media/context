/**
 * A workspace's change signal for one reader, pushed by its object over the tree socket (`treeSockets.js`).
 *
 * A device that keeps a copy of a workspace (the app's offline mirror) needs to know when something it may see has
 * changed, so it can catch up then and not on a timer. That cue came from the control plane's change log
 * (`apps/convex/functions/nodesFeed.ts` `head`), which for a workspace whose notes live here is a copy written
 * behind. The owner decided on 2026-11-06 that nothing about a note waits on the control plane, and that the object
 * pushes a note's changes, its mail included, rather than anybody polling for them
 * (`docs/decisions/storage-and-credentials/no-convex-for-notes.md`).
 *
 * The head is a digest of what this reader may see: each visible note's path and version, and the version of the
 * rules it was judged by. So it moves exactly when something the reader may see changes (a note's text, which is
 * also its mail; a note added, moved or removed; the rules), and a change the reader may not see leaves it as it
 * was. It is the same after a reconnect when nothing changed, so a socket closed for re-authorization every few
 * minutes costs the device no catch-up.
 *
 * Its second half is a digest of the access alone (`accessMark`), and moves only when what this reader may see is
 * decided differently: a share taken back, a note or folder made private, a group left. The device lists at once for
 * that and waits its floor for everything else (`apps/mobile/features/offline/feedPasses.ts`), so a note somebody may
 * no longer read leaves their device promptly while a busy workspace's saves do not list it again and again (SUPA-203).
 */

import { PrivacyOverrides, canSee, effectiveVisibility, isPlumbing } from "../privacy/engine.js";
import { parsedRules } from "./parsedRules.js";

/** Writes are gathered this long before heads are worked out again, so a burst of saves is one pass. */
export const HEAD_GATHER_MS = 1_000;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

async function digest(text) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(bytes.subarray(0, 16), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The key two readers share when they see the same: their scope and their names. */
export const clearanceKey = (clearance) => `${clearance.scope}|${[...clearance.names].sort().join(",")}`;

const NO_OVERRIDES = new PrivacyOverrides();
/** Asked inside a folder, to be judged by its rule alone: a rule's own key may be a note's, and no path is this name. */
const inside = (folder) => (folder === "" ? "\u0000" : `${folder}/\u0000`);
const parentOf = (path) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");

/** By the held rules object (one until its stored text changes, as `parsedRules`), then by clearance. */
const marksOnce = new WeakMap();

/**
 * What the rules let one clearance see, as text: the root, each folder whose rule answers differently from the folder
 * above it, and each note whose own setting answers differently from its folder. Two rules that show this reader the
 * same give the same text, so a change to somebody else's access, or a rule this reader cannot tell apart, moves nothing.
 */
export function accessMark(held, clearance) {
  let byClearance = marksOnce.get(held);
  if (byClearance === undefined) marksOnce.set(held, (byClearance = new Map()));
  const key = clearanceKey(clearance);
  const kept = byClearance.get(key);
  if (kept !== undefined) return kept;
  const { rules, overrides } = parsedRules(held);
  const sees = (path, notes) => canSee(path, clearance.scope, rules, notes, clearance.names);
  const lines = [`${sees(inside(""), NO_OVERRIDES)}`];
  for (const { prefix } of rules) {
    const open = sees(inside(prefix), NO_OVERRIDES);
    if (open !== sees(inside(parentOf(prefix)), NO_OVERRIDES)) lines.push(`folder\u0000${prefix}\u0000${open}`);
  }
  for (const path of overrides.keys()) {
    const open = sees(path, overrides);
    if (open !== sees(path, NO_OVERRIDES)) lines.push(`note\u0000${path}\u0000${open}`);
  }
  const mark = lines.sort().join("\n");
  byClearance.set(key, mark);
  return mark;
}

/**
 * Whether one of `moves` took a note or folder somewhere fewer people may read. No rule changes then, so the rules
 * alone do not show it. A move into the trash is a removal, not a narrowing.
 */
export function movedNarrower(held, moves) {
  if (held === null || held === undefined) return false;
  const { rules, overrides } = parsedRules(held);
  return moves.some(({ from, to }) => {
    if (typeof from !== "string" || typeof to !== "string" || isPlumbing(from) || isPlumbing(to)) return false;
    const now = effectiveVisibility(to, rules, overrides);
    return now !== "team" && now !== effectiveVisibility(from, rules, overrides);
  });
}

/** Every live file's path and version, in path order: what a head is a digest of. One read serves a whole pass. */
export const headFiles = (sql) => all(sql.exec("SELECT path, etag FROM ws_rows WHERE gone = 0 AND kind = 'file' ORDER BY path"));

/**
 * The head for one clearance, or `null` where nothing may be seen (no rules held: failing closed, as a listing does).
 * @param {() => {path: string, etag: string|null}[]} files  the live files (`headFiles`), asked only when rules are held
 * @param {object|null} held  the rules as `rows.rules("member")` holds them
 * @param {{scope: "private"|"team", names: ReadonlySet<string>}} clearance
 * @param {string} salt  the object's own secret and its count of narrowing moves (`treeSockets.js` `ws_tree_mark`)
 */
export async function headFor(files, held, clearance, salt) {
  if (held === null || held === undefined) return null;
  const { rules, overrides } = parsedRules(held);
  const lines = [`${held.accessVersion ?? ""}|${held.etag ?? ""}`];
  for (const file of files()) {
    if (typeof file.path !== "string" || !canSee(file.path, clearance.scope, rules, overrides, clearance.names)) continue;
    lines.push(`${file.path}\u0000${file.etag ?? ""}`);
  }
  return `${await digest(lines.join("\n"))}${await digest(`${salt}\n${accessMark(held, clearance)}`)}`;
}
