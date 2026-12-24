/**
 * The workspace object's share reads (`api.js` `shares`): the locator a share link follows, and the grant set a share
 * dialog shows for one row. Unfiltered, as `ws.facts.rows` is: the caller judges what it shows.
 *
 * - `ws.share.entry` `{noteId, kind}` → `{served, path}`: the path of the one live row of that kind holding the note
 *   id, or `null` when there is none or two hold it (a duplicate the repair has not fixed). Mirrors
 *   `lib/shares/entryNote.ts` `liveEntryOf`.
 * - `ws.share.list` `{path}` → `{served, row, own, inherited}`: the live row at `path` (`row: null` when none), its own
 *   grant record when that has a setting, else the nearest folder above it that has one. Mirrors `lib/nodes/shareList.ts`.
 *
 * Served only once the notes live here (home `object`); before that the control plane's own rows answer.
 */

import { HOMES } from "./api.js";
import { WorkspaceRowRefused } from "./rows.js";

export const SHARE_OPS = Object.freeze({ ENTRY: "ws.share.entry", LIST: "ws.share.list" });

const KINDS = new Set(["file", "folder"]);

/** The folders above a path, nearest first: "a/b/c.md" gives "a/b", then "a". */
const ancestorsNearestFirst = (path) =>
  path
    .split("/")
    .slice(0, -1)
    .map((_, index, parts) => parts.slice(0, index + 1).join("/"))
    .reverse();

/** A row's access record: keyed by its kind and its token (its note id, or its row id for a folder with none). */
const recordOf = (set, row) => set.rows.find((record) => record.kind === row.kind && record.token === (row.noteId ?? row.id)) ?? null;

/** A record has a setting when it carries a base or any grantee. */
const hasSetting = (record) => record !== null && (record.base !== null || record.grantees.length > 0);

/** Who and the role only: who wrote a grant (`grantedBy`) stays in the object, as the share list never shows it. */
const grantOf = (record, path = undefined) => ({
  ...(path === undefined ? {} : { path }),
  base: record.base,
  grantees: record.grantees.map((grantee) => ({ kind: grantee.kind, id: grantee.id, role: grantee.role })),
});

function entryAnswer(rows, fields) {
  if (typeof fields.noteId !== "string" || fields.noteId === "" || fields.noteId.length > 64) throw new WorkspaceRowRefused("a share names its note id");
  if (!KINDS.has(fields.kind)) throw new WorkspaceRowRefused("a share is a file or a folder");
  const live = rows.liveByNoteId(fields.noteId, fields.kind);
  return { served: true, path: live.length === 1 ? live[0].path : null };
}

function listAnswer(store, fields) {
  if (typeof fields.path !== "string" || fields.path === "" || fields.path.length > 4096 || fields.path.includes("\0")) throw new WorkspaceRowRefused("a share list names its path");
  const row = store.rows.byPath(fields.path);
  if (row === null) return { served: true, row: null };
  const set = typeof store.access?.set === "function" ? store.access.set() : null;
  const answer = { served: true, row: { kind: row.kind }, own: null, inherited: null };
  // No access set held: nothing is shown as granted, and the control plane's own list answers.
  if (set === null) return answer;
  const own = recordOf(set, row);
  if (hasSetting(own)) return { ...answer, own: grantOf(own) };
  for (const path of ancestorsNearestFirst(fields.path)) {
    const folder = store.rows.byPath(path);
    if (folder === null || folder.kind !== "folder") continue;
    const record = recordOf(set, folder);
    if (hasSetting(record)) return { ...answer, inherited: grantOf(record, path) };
  }
  return answer;
}

/** One of the share reads above, or null for any other op. */
export function shareCall(store, op, fields) {
  if (op !== SHARE_OPS.ENTRY && op !== SHARE_OPS.LIST) return null;
  if (store.rows.home() !== HOMES.OBJECT) return Response.json({ served: false });
  return Response.json(op === SHARE_OPS.ENTRY ? entryAnswer(store.rows, fields) : listAnswer(store, fields));
}
